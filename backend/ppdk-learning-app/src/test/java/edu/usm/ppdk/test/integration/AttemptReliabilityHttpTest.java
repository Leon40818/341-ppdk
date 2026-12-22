package edu.usm.ppdk.test.integration;

import edu.usm.ppdk.api.dto.TeacherSeedRequestDTO;
import edu.usm.ppdk.cases.identity.IIdentitySeedCase;
import edu.usm.ppdk.cases.curriculum.ICurriculumSeedCase;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.ActiveProfiles;
import tools.jackson.databind.json.JsonMapper;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManagerFactory;
import javax.sql.DataSource;
import java.net.URI;
import java.net.http.*;
import java.nio.file.*;
import java.security.KeyStore;
import java.security.cert.CertificateFactory;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import static org.junit.jupiter.api.Assertions.*;

/** 真实PG/HTTPS重试、回滚与竞争；提交确认故障只装饰真实commit，不替代存储。 */
@EnabledIfEnvironmentVariable(named="SERVICE_DB_IT",matches="true")
@ActiveProfiles({"test","db"})
@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT,properties={
        "server.ssl.enabled=${PPDK_HTTPS_IT:false}","server.ssl.key-store=${PPDK_TEST_KEYSTORE:}",
        "server.ssl.key-store-password=${PPDK_TEST_KEYSTORE_PASSWORD:}","server.ssl.key-store-type=PKCS12"})
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AttemptReliabilityHttpTest {
    @LocalServerPort int port;
    @Autowired IIdentitySeedCase identities;
    @Autowired ICurriculumSeedCase content;
    @Autowired DataSource database;
    @org.springframework.test.context.bean.override.mockito.MockitoSpyBean edu.usm.ppdk.domain.identity.service.ISessionService sessions;
    @org.springframework.test.context.bean.override.mockito.MockitoSpyBean(name="transactionManager") org.springframework.transaction.PlatformTransactionManager manager;
    @Autowired edu.usm.ppdk.domain.identity.adapter.port.ICredentialPort credentials;
    final JsonMapper json=JsonMapper.builder().build();
    final UUID teacherA=UUID.randomUUID(),teacherB=UUID.randomUUID();
    final String usernameA="attempt-reliability-"+teacherA,usernameB="attempt-reliability-"+teacherB,password="test-only-"+UUID.randomUUID();
    HttpClient client;String base;List<String> definitions;

    @BeforeAll void setup() throws Exception {
        identities.seedTeachers(List.of(new TeacherSeedRequestDTO(teacherA,usernameA,password),new TeacherSeedRequestDTO(teacherB,usernameB,password)));
        try(var input=getClass().getClassLoader().getResourceAsStream("seed/activities.json")){
            var source=json.readValue(input,Map.class);definitions=((List<?>)source.get("activities")).stream().map(json::writeValueAsString).toList();
        }
        assertEquals(6,content.seedContent(definitions,false));
        boolean tls="true".equals(System.getenv("PPDK_HTTPS_IT"));
        var builder=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5));
        if(tls){
            var trust=KeyStore.getInstance(KeyStore.getDefaultType());trust.load(null,null);
            try(var input=Files.newInputStream(Path.of(System.getenv("PPDK_TEST_CA")))){trust.setCertificateEntry("local-test-ca",CertificateFactory.getInstance("X.509").generateCertificate(input));}
            var factory=TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());factory.init(trust);
            var ssl=SSLContext.getInstance("TLS");ssl.init(null,factory.getTrustManagers(),null);builder.sslContext(ssl);
        }
        client=builder.build();base=(tls?"https":"http")+"://127.0.0.1:"+port+"/api/v1";
    }
    @AfterAll void close(){if(client!=null)client.close();}



    @AfterEach void resetFaultDecorators(){org.mockito.Mockito.reset(sessions,manager);}

    @Test void threeKnownTransientStatesRollbackWholeCaseTwiceThenCommitOnThirdTransaction() throws Exception {
        for(String state:List.of("40P01","40001","55P03")) {
            var f=activated(usernameA);var p=sample(f);var txs=observeTransactions();
            try(var fault=new RewardFault(p,state,2)) {
                assertEquals(201,upload(f.learner,p).statusCode());assertEquals(3,fault.calls());
                assertEquals(3,txs.size());assertEquals(3,new HashSet<>(txs).size());rows(p,1,5,1);
            }finally{org.mockito.Mockito.reset(sessions);}
        }
    }
    @Test void exhaustedTransientStatesReturn503AfterExactlyThreeFreshTransactionsWithoutPartialRows() throws Exception {
        for(String state:List.of("40P01","40001","55P03")) {
            var f=activated(usernameA);var p=sample(f);String before=sessionFingerprint(f.learner);var txs=observeTransactions();
            try(var fault=new RewardFault(p,state,10)) {
                unavailable(upload(f.learner,p));assertEquals(3,fault.calls());assertEquals(3,txs.size());assertEquals(3,new HashSet<>(txs).size());rows(p,0,0,0);assertEquals(before,sessionFingerprint(f.learner));
            }finally{org.mockito.Mockito.reset(sessions);}
            assertEquals(201,upload(f.learner,p).statusCode());rows(p,1,5,1);
        }
    }
    @Test void unknownStatementOrTransactionResolutionIsNeverRetriedInternally() throws Exception {
        for(String state:List.of("08007","40003")) {
            var f=activated(usernameA);var p=sample(f);String before=sessionFingerprint(f.learner);var txs=observeTransactions();
            try(var fault=new RewardFault(p,state,10)) {
                unavailable(upload(f.learner,p));assertEquals(1,fault.calls());assertEquals(1,txs.size());rows(p,0,0,0);assertEquals(before,sessionFingerprint(f.learner));
            }finally{org.mockito.Mockito.reset(sessions);}
            assertEquals(201,upload(f.learner,p).statusCode());rows(p,1,5,1);
        }
    }
    @Test void actualCommitWithLostConfirmationReturns503AndTenOriginalIdRetriesReturnOneStableReceipt() throws Exception {
        var f=activated(usernameA);var p=sample(f);var txs=observeTransactions();var dropped=new java.util.concurrent.atomic.AtomicBoolean();
        // 真实manager先完成提交，再模拟确认丢失；不声称真实网络断连。
        org.mockito.Mockito.doAnswer(call->{
            call.callRealMethod();
            if(scalar("SELECT count(*) FROM attempt WHERE id='"+p.get("attemptId")+"'::uuid")==1 && dropped.compareAndSet(false,true))
                throw new org.springframework.transaction.TransactionSystemException("Owned lost commit confirmation",new java.sql.SQLException("Owned unresolved acknowledgement","08007"));
            return null;
        }).when(manager).commit(org.mockito.ArgumentMatchers.any());
        unavailable(upload(f.learner,p));assertTrue(dropped.get());assertEquals(1,txs.size());rows(p,1,5,1);
        String received=text("SELECT received_at::text FROM attempt WHERE id='"+p.get("attemptId")+"'::uuid"),grant=text("SELECT md5(to_jsonb(g)::text) FROM reward_grant g WHERE attempt_id='"+p.get("attemptId")+"'::uuid");
        org.mockito.Mockito.reset(manager,sessions);Map<?,?> receipt=null;
        for(int n=0;n<10;n++){var r=upload(f.learner,p);assertEquals(200,r.statusCode());assertEquals(true,body(r).get("replayed"));if(receipt==null)receipt=body(r);else assertEquals(receipt,body(r));}
        rows(p,1,5,1);assertEquals(received,text("SELECT received_at::text FROM attempt WHERE id='"+p.get("attemptId")+"'::uuid"));assertEquals(grant,text("SELECT md5(to_jsonb(g)::text) FROM reward_grant g WHERE attempt_id='"+p.get("attemptId")+"'::uuid"));
    }
    @Test void newTransactionAfterRollbackRechecksRevokedSessionBeforeAnyReplayOrWrite() throws Exception {reauthorizationRace("revoked");}
    @Test void newTransactionAfterRollbackRechecksRotatedCsrfBeforeAnyReplayOrWrite() throws Exception {reauthorizationRace("csrf");}
    @Test void newTransactionAfterRollbackRechecksCurrentRoleAndContextInsteadOfCachedTeacher() throws Exception {reauthorizationRace("role");}

    private void reauthorizationRace(String mode) throws Exception {
        var f=activated(usernameA);var other=activated(usernameB);var requester=login(usernameA);var p=sample(f);String hash=credentials.hash(requester.cookie.split("=",2)[1]);
        var reached=new CountDownLatch(1);var release=new CountDownLatch(1);var calls=new java.util.concurrent.atomic.AtomicInteger();var txs=new ConcurrentLinkedQueue<String>();
        org.mockito.Mockito.doAnswer(call->{txs.add(currentTransactionId());if(calls.incrementAndGet()==2){reached.countDown();if(!release.await(8,TimeUnit.SECONDS))throw new IllegalStateException("Owned reauthorization barrier timed out");}return call.callRealMethod();})
                .when(sessions).require(org.mockito.ArgumentMatchers.anyString(),org.mockito.ArgumentMatchers.any(),org.mockito.ArgumentMatchers.anySet(),org.mockito.ArgumentMatchers.anyBoolean(),org.mockito.ArgumentMatchers.anyBoolean());
        var executor=Executors.newSingleThreadExecutor();
        try(var fault=new RewardFault(p,"40001",1)) {
            var request=executor.submit(()->upload(requester,p));String changed=null;
            try{assertTrue(reached.await(8,TimeUnit.SECONDS));rows(p,0,0,0);
                String mutation=switch(mode){case "revoked"->"revoked_at=clock_timestamp()";case "csrf"->"csrf_secret='"+credentials.generate()+"'";default->"mode='KIOSK',teacher_id=NULL,kiosk_device_id='"+other.classroomDevice+"'::uuid";};
                execute("UPDATE browser_session SET "+mutation+" WHERE credential_hash='"+hash+"'");changed=sessionFingerprint(requester);
            }finally{release.countDown();}
            var response=request.get(15,TimeUnit.SECONDS);code(mode.equals("revoked")?401:mode.equals("csrf")?403:404,mode.equals("revoked")?"AUTH_REQUIRED":mode.equals("csrf")?"CSRF_INVALID":"RESOURCE_NOT_FOUND",response);
            assertEquals(2,calls.get());assertEquals(2,new HashSet<>(txs).size());assertEquals(1,fault.calls());rows(p,0,0,0);
            assertEquals(changed,text("SELECT md5(to_jsonb(s)::text) FROM browser_session s WHERE credential_hash='"+hash+"'"));
        }finally{release.countDown();executor.shutdownNow();org.mockito.Mockito.reset(sessions);}
        var owner=login(usernameA);assertEquals(201,upload(owner,p).statusCode());rows(p,1,5,1);
    }
    @Test void twoIndependentSessionsCompetingDifferentBodiesCommitOnlyOneThenConflictOnOriginalObject() throws Exception {
        var f=activated(usernameA);var one=login(usernameA);var two=login(usernameA);var a=sample(f);var b=cloneMap(a);b.put("startedAt","2026-01-01T00:00:00Z");var executor=Executors.newFixedThreadPool(2);
        try(var blocker=database.getConnection()) {blocker.setAutoCommit(false);try(var s=blocker.createStatement()){s.execute("SELECT id FROM student_profile WHERE id='"+f.student+"'::uuid FOR UPDATE");}
            Future<HttpResponse<String>> ra=null,rb=null;
            try{ra=executor.submit(()->upload(one,a));rb=executor.submit(()->upload(two,b));waitForLocks("query LIKE '%student_profile%'");}finally{blocker.commit();}
            var r1=ra.get(15,TimeUnit.SECONDS);var r2=rb.get(15,TimeUnit.SECONDS);assertEquals(List.of(201,409),java.util.stream.Stream.of(r1.statusCode(),r2.statusCode()).sorted().toList());code(409,"ATTEMPT_CONFLICT",r1.statusCode()==409?r1:r2);rows(a,1,5,1);
            var winner=r1.statusCode()==201?a:b;var loser=r1.statusCode()==409?a:b;assertEquals(200,upload(one,winner).statusCode());code(409,"ATTEMPT_CONFLICT",upload(two,loser));
        }finally{executor.shutdownNow();}
    }
    @Test void realCrossStudentPrimaryKeyRaceForSameOwnerRestartsUsingOriginalParentAndReturns409() throws Exception {
        var first=activated(usernameA);var second=activated(usernameA);var one=login(usernameA);var two=login(usernameA);UUID id=UUID.randomUUID();var a=sample(first);var b=sample(second);a.put("attemptId",id.toString());b.put("attemptId",id.toString());
        String name="b13_pk_"+UUID.randomUUID().toString().replace("-","");long key=Math.abs(UUID.randomUUID().getMostSignificantBits()/2);var executor=Executors.newFixedThreadPool(2);
        execute("CREATE FUNCTION "+name+"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.id='"+id+"'::uuid THEN PERFORM pg_advisory_xact_lock("+key+"); END IF; RETURN NEW; END $$");
        try{execute("CREATE TRIGGER "+name+" BEFORE INSERT ON attempt FOR EACH ROW EXECUTE FUNCTION "+name+"()");
            try(var blocker=database.getConnection()){blocker.setAutoCommit(false);try(var s=blocker.createStatement()){s.execute("SELECT pg_advisory_xact_lock("+key+")");}Future<HttpResponse<String>> ra=null,rb=null;
                try{ra=executor.submit(()->upload(one,a));rb=executor.submit(()->upload(two,b));waitForLocks("wait_event='advisory' AND query LIKE '%INSERT INTO attempt%'");}finally{blocker.commit();}
                var r1=ra.get(15,TimeUnit.SECONDS);var r2=rb.get(15,TimeUnit.SECONDS);assertEquals(List.of(201,409),java.util.stream.Stream.of(r1.statusCode(),r2.statusCode()).sorted().toList());rows(a,1,5,1);
                var winner=r1.statusCode()==201?a:b;var loser=r1.statusCode()==409?a:b;assertEquals(200,upload(one,winner).statusCode());loser.put("contextId",UUID.randomUUID().toString());code(409,"ATTEMPT_CONFLICT",upload(two,loser));
                var stranger=login(usernameB);code(404,"RESOURCE_NOT_FOUND",upload(stranger,winner));code(404,"RESOURCE_NOT_FOUND",stranger.send("GET","/attempts/"+id,null,null,false));
            }finally{execute("DROP TRIGGER "+name+" ON attempt");}
        }finally{executor.shutdownNow();execute("DROP FUNCTION "+name+"()");}
    }

    @Test void actualPrimaryKeyConflictRollsBackBeforeFreshTransactionReauthorizesRevokedCaller() throws Exception {
        var losing=activated(usernameA);var winning=activated(usernameA);var requester=login(usernameA);var winner=login(usernameA);var a=sample(losing);var b=sample(winning);b.put("attemptId",a.get("attemptId"));String id=(String)a.get("attemptId"),hash=credentials.hash(requester.cookie.split("=",2)[1]);
        var recovery=new CountDownLatch(1);var release=new CountDownLatch(1);var txs=new ConcurrentLinkedQueue<String>();var calls=new java.util.concurrent.atomic.AtomicInteger();
        org.mockito.Mockito.doAnswer(call->{if(hash.equals(call.getArgument(0))){txs.add(currentTransactionId());if(calls.incrementAndGet()==2){recovery.countDown();if(!release.await(8,TimeUnit.SECONDS))throw new IllegalStateException("Owned PK recovery barrier timed out");}}return call.callRealMethod();})
                .when(sessions).require(org.mockito.ArgumentMatchers.anyString(),org.mockito.ArgumentMatchers.any(),org.mockito.ArgumentMatchers.anySet(),org.mockito.ArgumentMatchers.anyBoolean(),org.mockito.ArgumentMatchers.anyBoolean());
        String name="b13_reauth_"+UUID.randomUUID().toString().replace("-","");long key=Math.abs(UUID.randomUUID().getMostSignificantBits()/2);var executor=Executors.newSingleThreadExecutor();
        execute("CREATE FUNCTION "+name+"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.id='"+id+"'::uuid AND NEW.context_id='"+losing.context+"'::uuid THEN PERFORM pg_advisory_xact_lock("+key+"); END IF; RETURN NEW; END $$");
        try{execute("CREATE TRIGGER "+name+" BEFORE INSERT ON attempt FOR EACH ROW EXECUTE FUNCTION "+name+"()");
            try(var blocker=database.getConnection()){blocker.setAutoCommit(false);try(var s=blocker.createStatement()){s.execute("SELECT pg_advisory_xact_lock("+key+")");}Future<HttpResponse<String>> response=null;
                try{response=executor.submit(()->upload(requester,a));long until=System.nanoTime()+TimeUnit.SECONDS.toNanos(8);boolean waiting=false;while(System.nanoTime()<until){if(scalar("SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event='advisory' AND query LIKE '%INSERT INTO attempt%'")>=1){waiting=true;break;}Thread.sleep(25);}assertTrue(waiting,"Losing request must reach real pre-insert advisory barrier");assertEquals(201,upload(winner,b).statusCode());}finally{blocker.commit();}
                assertTrue(recovery.await(8,TimeUnit.SECONDS));rows(b,1,5,1);execute("UPDATE browser_session SET revoked_at=clock_timestamp() WHERE credential_hash='"+hash+"'");String revoked=text("SELECT md5(to_jsonb(s)::text) FROM browser_session s WHERE credential_hash='"+hash+"'");release.countDown();code(401,"AUTH_REQUIRED",response.get(15,TimeUnit.SECONDS));assertEquals(2,calls.get());assertEquals(2,new HashSet<>(txs).size());rows(b,1,5,1);assertEquals(revoked,text("SELECT md5(to_jsonb(s)::text) FROM browser_session s WHERE credential_hash='"+hash+"'"));assertEquals(winning.context,text("SELECT context_id::text FROM attempt WHERE id='"+id+"'::uuid"));
            }finally{release.countDown();execute("DROP TRIGGER "+name+" ON attempt");}
        }finally{release.countDown();executor.shutdownNow();execute("DROP FUNCTION "+name+"()");org.mockito.Mockito.reset(sessions);}
        assertEquals(200,upload(winner,b).statusCode());code(409,"ATTEMPT_CONFLICT",upload(winner,a));
    }
    private Queue<String> observeTransactions(){var txs=new ConcurrentLinkedQueue<String>();org.mockito.Mockito.doAnswer(call->{txs.add(currentTransactionId());return call.callRealMethod();}).when(sessions).require(org.mockito.ArgumentMatchers.anyString(),org.mockito.ArgumentMatchers.any(),org.mockito.ArgumentMatchers.anySet(),org.mockito.ArgumentMatchers.anyBoolean(),org.mockito.ArgumentMatchers.anyBoolean());return txs;}
    private String currentTransactionId() throws Exception {var c=(java.sql.Connection)Class.forName("org.springframework.jdbc.datasource.DataSourceUtils").getMethod("getConnection",javax.sql.DataSource.class).invoke(null,database);try(var s=c.createStatement();var r=s.executeQuery("SELECT pg_current_xact_id()::text")){assertTrue(r.next());return r.getString(1);}}
    private Map<String,Object> sample(Fixture f) throws Exception{return payload(fixtureCases("golden-attempts.json").get(1),f,UUID.randomUUID());}
    private HttpResponse<String> upload(State state,Map<?,?> p) throws Exception{return state.send("PUT","/attempts/"+p.get("attemptId"),json.writeValueAsString(p),null,true);}
    private void unavailable(HttpResponse<String> response){code(503,"RETRYABLE_FAILURE",response);assertEquals("1",response.headers().firstValue("Retry-After").orElseThrow());assertFalse(response.body().contains("Owned"));assertFalse(response.body().contains("SQLException"));}
    private String text(String query) throws Exception {try(var c=database.getConnection();var s=c.createStatement();var r=s.executeQuery(query)){assertTrue(r.next());return r.getString(1);}}
    private String sessionFingerprint(State state) throws Exception {String hash=credentials.hash(state.cookie.split("=",2)[1]);return text("SELECT md5(to_jsonb(s)::text) FROM browser_session s WHERE credential_hash='"+hash+"'");}
    /** nextval不随业务回滚，记录实际故障次数；目标仅本次Attempt奖励。 */
    private class RewardFault implements AutoCloseable {
        final String name="b13_fault_"+UUID.randomUUID().toString().replace("-","");
        RewardFault(Map<?,?> p,String state,int failures) throws Exception {
            execute("CREATE SEQUENCE "+name+"_seq");execute("CREATE FUNCTION "+name+"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.attempt_id='"+p.get("attemptId")+"'::uuid AND nextval('"+name+"_seq')<="+failures+" THEN RAISE EXCEPTION USING ERRCODE='"+state+"',MESSAGE='Owned retry fault'; END IF; RETURN NEW; END $$");
            execute("CREATE TRIGGER "+name+" BEFORE INSERT ON reward_grant FOR EACH ROW EXECUTE FUNCTION "+name+"()");
        }
        long calls() throws Exception{return scalar("SELECT last_value FROM "+name+"_seq");}
        public void close() throws Exception{try{execute("DROP TRIGGER "+name+" ON reward_grant");}finally{try{execute("DROP FUNCTION "+name+"()");}finally{execute("DROP SEQUENCE "+name+"_seq");}}}
    }
    private Fixture prepared(String username) throws Exception {
        var owner=login(username);ensureDeviceHeadroom(owner);
        String student=create(owner,"Attempt Demo");body(owner.send("PUT","/students/"+student+"/plan",plan("object-recognition"),"\"0\"",true));
        String context=UUID.randomUUID().toString(),device=UUID.randomUUID().toString();
        var tokenResp=owner.send("POST","/classroom/pairing-tokens","{\"suggestedLabel\":\"Reliability Tablet\"}",null,true);assertEquals(201,tokenResp.statusCode());
        var kiosk=new State();kiosk.csrf=(String)body(kiosk.send("GET","/auth/csrf",null,null,false)).get("token");
        var pairResp=kiosk.send("POST","/kiosk/pair",json.writeValueAsString(Map.of("code",body(tokenResp).get("shortCode"),"deviceId",device)),null,true);assertEquals(200,pairResp.statusCode());
        kiosk.csrf=(String)body(kiosk.send("GET","/auth/csrf",null,null,false)).get("token");
        String classroomDevice=(String)body(pairResp).get("classroomDeviceId");
        var assigned=owner.send("POST","/classroom/devices/"+classroomDevice+"/assign",json.writeValueAsString(Map.of("studentId",student,"contextId",context)),null,true);assertEquals(201,assigned.statusCode());
        String digest=(String)((Map<?,?>)body(assigned).get("context")).get("bundleDigest");
        var bundleResponse=owner.send("GET","/learning-contexts/"+context+"/bundle",null,null,false);assertEquals(200,bundleResponse.statusCode());
        return new Fixture(kiosk,student,context,device,classroomDevice,digest,body(bundleResponse));
    }
    private void ensureDeviceHeadroom(State owner) throws Exception {
        var items=(List<?>)body(owner.send("GET","/classroom/devices",null,null,false)).get("devices");
        while(items.size()>=8){
            String oldest=(String)((Map<?,?>)items.getFirst()).get("classroomDeviceId");
            assertEquals(204,owner.send("DELETE","/classroom/devices/"+oldest,null,null,true).statusCode());
            items=(List<?>)body(owner.send("GET","/classroom/devices",null,null,false)).get("devices");
        }
    }
    private Fixture activated(String username) throws Exception {var f=prepared(username);activate(f);return f;}
    private void activate(Fixture f) throws Exception {assertEquals(200,f.learner.send("POST","/kiosk/contexts/"+f.context+"/activate",json.writeValueAsString(Map.of("bundleDigest",f.digest)),null,true).statusCode());}
    private record Fixture(State learner,String student,String context,String device,String classroomDevice,String digest,Map<?,?> bundle) { }
    private List<Map<?,?>> fixtureCases(String file) throws Exception {try(var input=getClass().getClassLoader().getResourceAsStream("evidence-fixtures/"+file)){assertNotNull(input);return ((List<?>)json.readValue(input,Map.class).get("cases")).stream().<Map<?,?>>map(v->(Map<?,?>)v).toList();}}
    private Map<String,Object> payload(Map<?,?> sample,Fixture f,UUID attempt) {var result=cloneMap((Map<?,?>)sample.get("request"));result.put("attemptId",attempt.toString());result.put("contextId",f.context);result.put("deviceId",f.device);return result;}
    private Map<String,Object> cloneMap(Map<?,?> source) {return json.readValue(json.writeValueAsString(source),Map.class);}
    private void rows(Map<?,?> payload,int attempts,int items,int rewards) throws Exception {String id=(String)payload.get("attemptId");assertEquals(attempts,scalar("SELECT count(*) FROM attempt WHERE id='"+id+"'::uuid"));assertEquals(items,scalar("SELECT count(*) FROM item_result WHERE attempt_id='"+id+"'::uuid"));assertEquals(rewards,scalar("SELECT count(*) FROM reward_grant WHERE attempt_id='"+id+"'::uuid"));}
    private void waitForLocks(String predicate) throws Exception {long until=System.nanoTime()+TimeUnit.SECONDS.toNanos(8),waiting=0;while(System.nanoTime()<until){waiting=scalar("SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND "+predicate);if(waiting>=2)break;Thread.sleep(25);}assertTrue(waiting>=2,"Both real requests must reach the database barrier");}
    private String draft(String alias){return json.writeValueAsString(Map.of("alias",alias,"avatarKey","AVATAR_1","settings",Map.of("optionCount",3,"soundEnabled",false,"celebrationEnabled",false,"rewardKind","STAR")));}
    private String plan(String activity){return json.writeValueAsString(Map.of("entries",List.of(Map.of("activityId",activity,"activityVersion",1))));}
    private String create(State state,String alias) throws Exception {var response=state.send("POST","/students",draft(alias),null,true);assertEquals(201,response.statusCode());return (String)body(response).get("id");}
    private Map<?,?> body(HttpResponse<String> response){return json.readValue(response.body(),Map.class);}
    private void code(int status,String code,HttpResponse<String> response){assertEquals(status,response.statusCode());assertEquals(code,body(response).get("code"));assertEquals("no-store",response.headers().firstValue("Cache-Control").orElseThrow());}
    private long scalar(String query) throws Exception {try(var c=database.getConnection();var s=c.createStatement();var r=s.executeQuery(query)){assertTrue(r.next());return r.getLong(1);}}
    private void execute(String query) throws Exception {try(var c=database.getConnection();var s=c.createStatement()){s.execute(query);}}
    private State login(String username) throws Exception {var state=new State();state.csrf=(String)body(state.send("GET","/auth/csrf",null,null,false)).get("token");
        assertEquals(200,state.send("POST","/auth/login",json.writeValueAsString(Map.of("username",username,"password",password)),null,true).statusCode());
        state.csrf=(String)body(state.send("GET","/auth/csrf",null,null,false)).get("token");return state;}
    private class State {
        String cookie,csrf;
        HttpResponse<String> send(String method,String path,String body,String etag,boolean proof) throws Exception {
            var request=HttpRequest.newBuilder(URI.create(base+path)).timeout(Duration.ofSeconds(20));
            if(cookie!=null)request.header("Cookie",cookie);if(proof && csrf!=null)request.header("X-CSRF-TOKEN",csrf);if(etag!=null)request.header("If-Match",etag);
            if(body!=null)request.header("Content-Type","application/json");request.method(method,body==null?HttpRequest.BodyPublishers.noBody():HttpRequest.BodyPublishers.ofString(body));
            var response=client.send(request.build(),HttpResponse.BodyHandlers.ofString());response.headers().firstValue("Set-Cookie").ifPresent(value->cookie=value.split(";",2)[0]);return response;
        }
    }
}
