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

/** 真实PG与网络连接；并发用独立会话及实际数据库等待屏障，无MockMvc。 */
@EnabledIfEnvironmentVariable(named="SERVICE_DB_IT",matches="true")
@ActiveProfiles({"test","db"})
@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT,properties={
        "server.ssl.enabled=${PPDK_HTTPS_IT:false}","server.ssl.key-store=${PPDK_TEST_KEYSTORE:}",
        "server.ssl.key-store-password=${PPDK_TEST_KEYSTORE_PASSWORD:}","server.ssl.key-store-type=PKCS12"})
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class AttemptHttpTest {
    @LocalServerPort int port;
    @Autowired IIdentitySeedCase identities;
    @Autowired ICurriculumSeedCase content;
    @Autowired DataSource database;
    @org.springframework.test.context.bean.override.mockito.MockitoSpyBean edu.usm.ppdk.domain.learning.service.IEvidenceValidationService validation;
    final JsonMapper json=JsonMapper.builder().build();
    final UUID teacherA=UUID.randomUUID(),teacherB=UUID.randomUUID();
    final String usernameA="attempt-"+teacherA,usernameB="attempt-"+teacherB,password="test-only-"+UUID.randomUUID();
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


    @Test void fullTeacherToLearnerUploadReauthenticationAndOwnedDetailForFiveGoldenCases() throws Exception {
        for(var sample:fixtureCases("golden-attempts.json").subList(0,5)) {
            var f=activated(usernameA);var payload=payload(sample,f,UUID.randomUUID());String path="/attempts/"+payload.get("attemptId");
            var response=f.learner.send("PUT",path,json.writeValueAsString(payload),null,true);assertEquals(201,response.statusCode());
            var receipt=body(response);var expected=(Map<?,?>)sample.get("expected");assertEquals(expected.get("state"),receipt.get("state"));assertEquals(expected.get("counts"),receipt.get("counts"));assertEquals(expected.get("rewardKind"),receipt.get("rewardKind"));assertEquals(false,receipt.get("replayed"));
            rows(payload,1,5,expected.get("rewardKind")==null?0:1);
            code(403,"ROLE_FORBIDDEN",f.learner.send("GET",path,null,null,false));
            var owner=login(usernameA);var detail=owner.send("GET",path,null,null,false);assertEquals(200,detail.statusCode());var d=body(detail);
            assertEquals(Set.of("receipt","activityId","activityVersion","settings","deviceId","occurredAt","activeMs","items","adultAssistance","context","bundle","evidence"),d.keySet());
            assertEquals(receipt,d.get("receipt"));assertEquals(payload,d.get("evidence"));assertEquals("UNKNOWN",d.get("adultAssistance"));assertEquals(java.time.Instant.parse((String)payload.get("endedAt")),java.time.Instant.parse((String)d.get("occurredAt")));assertEquals(f.bundle,d.get("bundle"));
            var outcomes=((List<?>)d.get("items")).stream().map(i->((Map<?,?>)i).get("outcome")).toList();assertEquals(expected.get("itemOutcomes"),outcomes);
            var other=login(usernameB);code(404,"RESOURCE_NOT_FOUND",other.send("GET",path,null,null,false));
        }
    }
    @Test void tenReplaysEquivalentNormalizationAndNewPracticeRetainOriginalReceipt() throws Exception {
        var f=activated(usernameA);var payload=payload(fixtureCases("golden-attempts.json").get(1),f,UUID.randomUUID());String path="/attempts/"+payload.get("attemptId");
        var first=f.learner.send("PUT",path,json.writeValueAsString(payload),null,true);assertEquals(201,first.statusCode());var receipt=cloneMap(body(first));receipt.put("replayed",true);
        var equivalent=cloneMap(payload);for(String key:List.of("attemptId","contextId","deviceId"))equivalent.put(key,((String)equivalent.get(key)).toUpperCase(Locale.ROOT));
        for(String key:List.of("startedAt","endedAt"))equivalent.put(key,java.time.format.DateTimeFormatter.ISO_OFFSET_DATE_TIME.format(java.time.OffsetDateTime.parse((String)equivalent.get(key)).withOffsetSameInstant(java.time.ZoneOffset.ofHours(8))));
        for(int n=0;n<10;n++) {var retry=f.learner.send("PUT",path.toUpperCase(Locale.ROOT).replace("/ATTEMPTS/","/attempts/"),json.writeValueAsString(new TreeMap<>(equivalent)),null,true);assertEquals(200,retry.statusCode());assertEquals(receipt,body(retry));}
        rows(payload,1,5,1);
        var changed=cloneMap(payload);changed.put("contextId",UUID.randomUUID().toString());changed.put("deviceId",UUID.randomUUID().toString());
        code(409,"ATTEMPT_CONFLICT",f.learner.send("PUT",path,json.writeValueAsString(changed),null,true));
        var owner=login(usernameA);code(409,"ATTEMPT_CONFLICT",owner.send("PUT",path,json.writeValueAsString(changed),null,true));
        var other=login(usernameB);code(404,"RESOURCE_NOT_FOUND",other.send("PUT",path,json.writeValueAsString(changed),null,true));
        var again=cloneMap(payload);again.put("attemptId",UUID.randomUUID().toString());assertEquals(201,f.learner.send("PUT","/attempts/"+again.get("attemptId"),json.writeValueAsString(again),null,true).statusCode());rows(again,1,5,1);rows(payload,1,5,1);
    }
    @Test void allFixedSelectInvalidBodiesRejectWithoutPartialRows() throws Exception {
        var f=activated(usernameA);int seen=0;
        for(var sample:fixtureCases("invalid-attempts.json")) {
            if(!((Map<?,?>)sample.get("request")).get("activityId").equals("object-recognition"))continue;
            seen++;var p=payload(sample,f,UUID.randomUUID());code(422,(String)sample.get("expectedCode"),f.learner.send("PUT","/attempts/"+p.get("attemptId"),json.writeValueAsString(p),null,true));rows(p,0,0,0);
        }
        assertEquals(10,seen);
    }
    @Test void strictShapesMissingCsrfMalformedJsonAndBodyLimitCannotWrite() throws Exception {
        var f=activated(usernameA);var p=payload(fixtureCases("golden-attempts.json").get(1),f,UUID.randomUUID());String path="/attempts/"+p.get("attemptId");
        var overpost=cloneMap(p);overpost.put("rewardKind","STAR");code(422,"VALIDATION_FAILED",f.learner.send("PUT",path,json.writeValueAsString(overpost),null,true));
        for(Object value:List.of(5000.0,true,"5000")){var changed=cloneMap(p);changed.put("activeMs",value);code(422,"VALIDATION_FAILED",f.learner.send("PUT",path,json.writeValueAsString(changed),null,true));}
        var missing=cloneMap(p);missing.remove("endedAt");code(422,"VALIDATION_FAILED",f.learner.send("PUT",path,json.writeValueAsString(missing),null,true));
        var submillis=cloneMap(p);submillis.put("startedAt","2026-10-15T00:00:00.0001Z");code(422,"VALIDATION_FAILED",f.learner.send("PUT",path,json.writeValueAsString(submillis),null,true));
        code(422,"ID_MISMATCH",f.learner.send("PUT","/attempts/"+UUID.randomUUID(),json.writeValueAsString(p),null,true));
        var badId=cloneMap(p);badId.put("attemptId","a".repeat(100));code(400,"MALFORMED_REQUEST",f.learner.send("PUT",path,json.writeValueAsString(badId),null,true));
        code(403,"CSRF_INVALID",f.learner.send("PUT",path,json.writeValueAsString(p),null,false));
        code(400,"MALFORMED_REQUEST",f.learner.send("PUT",path,"{\"attemptId\":\"one\",\"attemptId\":\"two\"}",null,true));
        code(413,"PAYLOAD_TOO_LARGE",f.learner.send("PUT",path,"{\"padding\":\""+"a".repeat(1_048_576)+"\"}",null,true));rows(p,0,0,0);
    }
    @Test void preparedDeviceAndActivityBindingsThenArchivedClosedHistory() throws Exception {
        var f=prepared(usernameA);var p=payload(fixtureCases("golden-attempts.json").get(1),f,UUID.randomUUID());String path="/attempts/"+p.get("attemptId");
        code(403,"CONTEXT_NOT_ACTIVATED",f.learner.send("PUT",path,json.writeValueAsString(p),null,true));activate(f);
        var wrong=cloneMap(p);wrong.put("deviceId",UUID.randomUUID().toString());code(422,"EVIDENCE_CONTEXT_MISMATCH",f.learner.send("PUT",path,json.writeValueAsString(wrong),null,true));
        wrong=cloneMap(p);wrong.put("activityId","quantity-one-five");code(422,"EVIDENCE_CONTEXT_MISMATCH",f.learner.send("PUT",path,json.writeValueAsString(wrong),null,true));rows(p,0,0,0);
        execute("UPDATE student_profile SET alias='Edited current profile',option_count=2,reward_kind='LEAF',archived_at=CURRENT_TIMESTAMP(3),version=version+1,updated_at=CURRENT_TIMESTAMP(3) WHERE id='"+f.student+"'::uuid");
        var first=f.learner.send("PUT",path,json.writeValueAsString(p),null,true);assertEquals(201,first.statusCode());assertEquals("STAR",body(first).get("rewardKind"));rows(p,1,5,1);
        var owner=login(usernameA);
        // Force-releasing closes context while BR-41 preserves paired Kiosk upload capability; unpairing revokes Kiosk immediately!
        assertEquals(200,owner.send("POST","/classroom/devices/"+f.classroomDevice+"/release","{\"force\":true}",null,true).statusCode());
        assertEquals(200,f.learner.send("PUT",path,json.writeValueAsString(p),null,true).statusCode());
        assertEquals(204,owner.send("DELETE","/classroom/devices/"+f.classroomDevice,null,null,true).statusCode());
        String revokedCookie=f.learner.cookie;
        assertEquals("ANONYMOUS",body(f.learner.send("GET","/auth/session",null,null,false)).get("mode"));
        f.learner.cookie=revokedCookie;
        code(401,"AUTH_REQUIRED",f.learner.send("PUT",path,json.writeValueAsString(p),null,true));
        assertEquals(200,owner.send("PUT",path,json.writeValueAsString(p),null,true).statusCode());
        var pending=cloneMap(p);pending.put("attemptId",UUID.randomUUID().toString());var later=owner.send("PUT","/attempts/"+pending.get("attemptId"),json.writeValueAsString(pending),null,true);assertEquals(201,later.statusCode());assertEquals("STAR",body(later).get("rewardKind"));rows(pending,1,5,1);
        var detail=body(owner.send("GET",path,null,null,false));assertEquals(f.bundle,detail.get("bundle"));assertEquals("CLOSED",((Map<?,?>)detail.get("context")).get("status"));
    }
    @Test void rawTransportRejectsUtf16AndMalformedUtf8WhileUtf8BomCanonicalizes() throws Exception {
        var f=activated(usernameA);var p=payload(fixtureCases("golden-attempts.json").get(1),f,UUID.randomUUID());String path="/attempts/"+p.get("attemptId");
        String text=json.writeValueAsString(p);
        code(400,"MALFORMED_REQUEST",raw(f.learner,path,text.getBytes(java.nio.charset.StandardCharsets.UTF_16LE)));
        code(400,"MALFORMED_REQUEST",raw(f.learner,path,text.getBytes(java.nio.charset.StandardCharsets.UTF_16)));
        code(400,"MALFORMED_REQUEST",raw(f.learner,path,new byte[]{'{','"',(byte)0xc3,0x28,'"','}',}));rows(p,0,0,0);
        byte[] utf8=text.getBytes(java.nio.charset.StandardCharsets.UTF_8),bom=new byte[utf8.length+3];bom[0]=(byte)0xef;bom[1]=(byte)0xbb;bom[2]=(byte)0xbf;System.arraycopy(utf8,0,bom,3,utf8.length);
        assertEquals(201,raw(f.learner,path,bom).statusCode());rows(p,1,5,1);
        assertEquals(200,f.learner.send("PUT",path,text,null,true).statusCode());rows(p,1,5,1);
    }
    private HttpResponse<String> raw(State state,String path,byte[] bytes) throws Exception {
        var request=HttpRequest.newBuilder(URI.create(base+path)).timeout(Duration.ofSeconds(20)).header("Cookie",state.cookie).header("X-CSRF-TOKEN",state.csrf).header("Content-Type","application/json")
                .PUT(HttpRequest.BodyPublishers.ofByteArray(bytes)).build();return client.send(request,HttpResponse.BodyHandlers.ofString());
    }
    @Test void realThirdItemAndRewardSqlFailuresRollbackEverythingThenOriginalIdSucceeds() throws Exception {
        var f=activated(usernameA);var p=payload(fixtureCases("golden-attempts.json").get(1),f,UUID.randomUUID());String id=(String)p.get("attemptId");
        for(String mode:List.of("item_result","reward_grant","item_unique","attempt_other_unique")) {
            String table=mode.equals("item_unique")?"item_result":mode.equals("attempt_other_unique")?"attempt":mode;
            String name="b8_fail_"+UUID.randomUUID().toString().replace("-","");String condition=(table.equals("attempt")?"NEW.id":"NEW.attempt_id")+"='"+id+"'::uuid"+(table.equals("item_result")?" AND NEW.position=3":"");
            String fault=mode.equals("item_unique")?"NEW.item_id := (SELECT item_id FROM item_result WHERE attempt_id=NEW.attempt_id ORDER BY position LIMIT 1);":mode.equals("attempt_other_unique")?"RAISE EXCEPTION 'Injected other unique failure' USING ERRCODE='23505',CONSTRAINT='b8_other_unique';":"RAISE EXCEPTION 'Injected attempt result failure';";
            execute("CREATE FUNCTION "+name+"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF "+condition+" THEN "+fault+" END IF; RETURN NEW; END $$");
            try {execute("CREATE TRIGGER "+name+" BEFORE INSERT ON "+table+" FOR EACH ROW EXECUTE FUNCTION "+name+"()");
                try{code(500,"INTERNAL_ERROR",f.learner.send("PUT","/attempts/"+id,json.writeValueAsString(p),null,true));}
                finally{execute("DROP TRIGGER "+name+" ON "+table);}
            } finally{execute("DROP FUNCTION "+name+"()");}
            rows(p,0,0,0);
        }
        assertEquals(201,f.learner.send("PUT","/attempts/"+id,json.writeValueAsString(p),null,true).statusCode());rows(p,1,5,1);
    }
    @Test void replayAndDetailNeverReinterpretStoredResultsWithCurrentValidator() throws Exception {
        var f=activated(usernameA);var p=payload(fixtureCases("golden-attempts.json").get(1),f,UUID.randomUUID());String path="/attempts/"+p.get("attemptId");
        var response=f.learner.send("PUT",path,json.writeValueAsString(p),null,true);assertEquals(201,response.statusCode());
        org.mockito.Mockito.doThrow(new IllegalStateException("Injected validator change after first acceptance")).when(validation).validate(org.mockito.ArgumentMatchers.any(),org.mockito.ArgumentMatchers.any(),org.mockito.ArgumentMatchers.any());
        try {
            var replay=f.learner.send("PUT",path,json.writeValueAsString(p),null,true);assertEquals(200,replay.statusCode());assertEquals(body(response).get("receivedAt"),body(replay).get("receivedAt"));
            var owner=login(usernameA);assertEquals(200,owner.send("GET",path,null,null,false).statusCode());rows(p,1,5,1);
            var fresh=cloneMap(p);fresh.put("attemptId",UUID.randomUUID().toString());code(500,"INTERNAL_ERROR",owner.send("PUT","/attempts/"+fresh.get("attemptId"),json.writeValueAsString(fresh),null,true));rows(fresh,0,0,0);
        } finally {org.mockito.Mockito.reset(validation);}
    }
    @Test void independentTeacherSessionsObserveStudentBarrierAndCommitOneAttempt() throws Exception {
        var f=activated(usernameA);var one=login(usernameA);var two=login(usernameA);var p=payload(fixtureCases("golden-attempts.json").get(1),f,UUID.randomUUID());var executor=Executors.newFixedThreadPool(2);
        try(var blocker=database.getConnection()){blocker.setAutoCommit(false);try(var s=blocker.createStatement()){s.execute("SELECT id FROM student_profile WHERE id='"+f.student+"'::uuid FOR UPDATE");}
            Future<HttpResponse<String>> a=null,b=null;
            try{a=executor.submit(()->one.send("PUT","/attempts/"+p.get("attemptId"),json.writeValueAsString(p),null,true));b=executor.submit(()->two.send("PUT","/attempts/"+p.get("attemptId"),json.writeValueAsString(p),null,true));waitForLocks("query LIKE '%student_profile%'");}finally{blocker.commit();}
            var r1=a.get(15,TimeUnit.SECONDS);var r2=b.get(15,TimeUnit.SECONDS);assertEquals(List.of(200,201),java.util.stream.Stream.of(r1.statusCode(),r2.statusCode()).sorted().toList());rows(p,1,5,1);
        }finally{executor.shutdownNow();}
    }
    @Test void crossStudentPrimaryKeyConflictRecoversInNewTransactionAndHidesOtherOwner() throws Exception {
        var one=activated(usernameA);var two=activated(usernameB);UUID shared=UUID.randomUUID();var sample=fixtureCases("golden-attempts.json").get(1);var p1=payload(sample,one,shared);var p2=payload(sample,two,shared);
        String name="b8_wait_"+UUID.randomUUID().toString().replace("-","");long key=Math.abs(UUID.randomUUID().getMostSignificantBits()/2);
        execute("CREATE FUNCTION "+name+"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.id='"+shared+"'::uuid THEN PERFORM pg_advisory_xact_lock("+key+"); END IF; RETURN NEW; END $$");var executor=Executors.newFixedThreadPool(2);
        try {execute("CREATE TRIGGER "+name+" BEFORE INSERT ON attempt FOR EACH ROW EXECUTE FUNCTION "+name+"()");
            try(var blocker=database.getConnection()){blocker.setAutoCommit(false);try(var s=blocker.createStatement()){s.execute("SELECT pg_advisory_xact_lock("+key+")");}
                Future<HttpResponse<String>> a=null,b=null;
                try{a=executor.submit(()->one.learner.send("PUT","/attempts/"+shared,json.writeValueAsString(p1),null,true));b=executor.submit(()->two.learner.send("PUT","/attempts/"+shared,json.writeValueAsString(p2),null,true));waitForLocks("wait_event='advisory' AND query LIKE '%INSERT INTO attempt%'");}finally{blocker.commit();}
                var r1=a.get(15,TimeUnit.SECONDS);var r2=b.get(15,TimeUnit.SECONDS);assertEquals(List.of(201,404),java.util.stream.Stream.of(r1.statusCode(),r2.statusCode()).sorted().toList());code(404,"RESOURCE_NOT_FOUND",r1.statusCode()==404?r1:r2);rows(p1,1,5,1);
            }finally{execute("DROP TRIGGER "+name+" ON attempt");}
        }finally{executor.shutdownNow();execute("DROP FUNCTION "+name+"()");}
    }
    private Fixture prepared(String username) throws Exception {
        var owner=login(username);ensureDeviceHeadroom(owner);
        String student=create(owner,"Attempt Demo");body(owner.send("PUT","/students/"+student+"/plan",plan("object-recognition"),"\"0\"",true));
        String context=UUID.randomUUID().toString(),device=UUID.randomUUID().toString();
        var tokenResp=owner.send("POST","/classroom/pairing-tokens","{\"suggestedLabel\":\"Attempt Tablet\"}",null,true);assertEquals(201,tokenResp.statusCode());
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
