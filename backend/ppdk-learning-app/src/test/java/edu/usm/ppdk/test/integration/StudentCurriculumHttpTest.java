package edu.usm.ppdk.test.integration;

import edu.usm.ppdk.api.dto.TeacherSeedRequestDTO;
import edu.usm.ppdk.cases.identity.IIdentitySeedCase;
import edu.usm.ppdk.cases.curriculum.ICurriculumSeedCase;
import edu.usm.ppdk.domain.curriculum.model.aggregate.ActivityVersionAggregate;
import edu.usm.ppdk.domain.curriculum.model.valobj.ActivityKeyVO;
import edu.usm.ppdk.domain.curriculum.model.valobj.ContentResourceVO;
import edu.usm.ppdk.domain.identity.adapter.port.ICredentialPort;
import edu.usm.ppdk.infrastructure.adapter.port.ActivityDefinitionCodec;
import edu.usm.ppdk.types.exception.BusinessException;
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
import java.sql.SQLException;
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
class StudentCurriculumHttpTest {
    @LocalServerPort int port;
    @Autowired IIdentitySeedCase identities;
    @Autowired ICurriculumSeedCase content;
    @Autowired ActivityDefinitionCodec codec;
    @Autowired DataSource database;
    @Autowired ICredentialPort credentials;
    final JsonMapper json=JsonMapper.builder().build();
    final UUID teacherA=UUID.randomUUID(),teacherB=UUID.randomUUID();
    final String usernameA="curriculum-"+teacherA,usernameB="curriculum-"+teacherB,password="test-only-"+UUID.randomUUID();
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

    @Test void createsAndReadsOwnedUnicodeStudentWithEtag() throws Exception {
        var a=login(usernameA);String alias="😀".repeat(40);
        var response=a.send("POST","/students",draft(" "+alias+" "),null,true);
        assertEquals(201,response.statusCode());assertEquals("\"1\"",response.headers().firstValue("ETag").orElseThrow());
        var created=body(response);assertEquals(Set.of("id","ownerTeacherId","alias","avatarKey","settings","archived","version"),created.keySet());
        assertEquals(alias,created.get("alias"));assertEquals(teacherA.toString(),created.get("ownerTeacherId"));assertEquals(false,created.get("archived"));
        String id=(String)created.get("id");
        var read=a.send("GET","/students/"+id.toUpperCase(Locale.ROOT),null,null,false);
        assertEquals(200,read.statusCode());assertEquals(created,body(read));assertEquals("no-store",read.headers().firstValue("Cache-Control").orElseThrow());
        var b=login(usernameB);code(404,"RESOURCE_NOT_FOUND",b.send("GET","/students/"+id,null,null,false));
        code(404,"RESOURCE_NOT_FOUND",a.send("GET","/students/"+UUID.randomUUID(),null,null,false));
    }

    @Test void invalidStudentInputAndCsrfCannotWrite() throws Exception {
        var a=login(usernameA);long before=count("student_profile");
        var valid=draft("Input Demo");
        for(String invalid:List.of("{}",valid.replace("\"optionCount\":3","\"optionCount\":2.0"),
                valid.replace("\"soundEnabled\":false","\"soundEnabled\":\"false\""),
                valid.replace("\"rewardKind\":\"STAR\"","\"rewardKind\":null"),
                valid.substring(0,valid.length()-1)+",\"ownerTeacherId\":\""+teacherB+"\"}",draft("a\u0000b"),draft("\u3000"),draft("😀".repeat(41)))){
            code(422,"VALIDATION_FAILED",a.send("POST","/students",invalid,null,true));
        }
        var badAvatar=a.send("POST","/students",valid.replace("\"AVATAR_1\"","\"AVATAR_3\""),null,true);
        code(422,"VALIDATION_FAILED",badAvatar);
        assertEquals("avatarKey",((Map<?,?>)((List<?>)body(badAvatar).get("fieldErrors")).getFirst()).get("path"));
        var badReward=a.send("POST","/students",valid.replace("\"STAR\"","\"GOLD\""),null,true);
        code(422,"VALIDATION_FAILED",badReward);
        assertEquals("settings.rewardKind",((Map<?,?>)((List<?>)body(badReward).get("fieldErrors")).getFirst()).get("path"));
        var blankUnicode=a.send("POST","/students",draft("\u3000"),null,true);
        code(422,"VALIDATION_FAILED",blankUnicode);
        assertEquals("alias",((Map<?,?>)((List<?>)body(blankUnicode).get("fieldErrors")).getFirst()).get("path"));
        code(400,"MALFORMED_REQUEST",a.send("POST","/students","{\"alias\":\"one\",\"alias\":\"two\"}",null,true));
        code(403,"CSRF_INVALID",a.send("POST","/students",valid,null,false));
        assertEquals(before,count("student_profile"));
        code(400,"MALFORMED_REQUEST",a.send("GET","/students/1-1-1-1-1",null,null,false));
    }

    @Test void unicodeWhitespaceAndNfdAliasNormalizesCleanlyThroughContextPreparation() throws Exception {
        var a=login(usernameA);
        var created=a.send("POST","/students",draft("\u3000  Cafe\u0301  \u3000"),null,true);
        assertEquals(201,created.statusCode());
        var student=body(created);
        assertEquals("Café",student.get("alias"));
        String studentId=(String)student.get("id");
        var planned=a.send("PUT","/students/"+studentId+"/plan",plan("object-recognition"),"\"0\"",true);
        assertEquals(200,planned.statusCode());
        String contextId=UUID.randomUUID().toString();
        var tok=a.send("POST","/classroom/pairing-tokens","{\"suggestedLabel\":\"Unicode Tablet\"}",null,true);assertEquals(201,tok.statusCode());
        var kiosk=new State();kiosk.csrf=(String)body(kiosk.send("GET","/auth/csrf",null,null,false)).get("token");
        var paired=kiosk.send("POST","/kiosk/pair",json.writeValueAsString(Map.of("code",body(tok).get("shortCode"),"deviceId",UUID.randomUUID().toString())),null,true);assertEquals(200,paired.statusCode());
        String classroomDeviceId=(String)body(paired).get("classroomDeviceId");
        var prepared=a.send("POST","/classroom/devices/"+classroomDeviceId+"/assign",json.writeValueAsString(Map.of(
                "studentId",studentId,"contextId",contextId)),null,true);
        assertEquals(201,prepared.statusCode());
        var bundle=body(a.send("GET","/learning-contexts/"+contextId+"/bundle",null,null,false));
        assertEquals("Café",((Map<?,?>)bundle.get("student")).get("alias"));
        assertEquals(204,a.send("DELETE","/classroom/devices/"+classroomDeviceId,null,null,true).statusCode());
    }

    @Test void paginatedListIsOwnerScopedAndEmptyPageRetainsTotal() throws Exception {
        var a=login(usernameA);var b=login(usernameB);
        String one=create(a,"Page One"),two=create(a,"Page Two");create(b,"Other Owner");
        execute("UPDATE student_profile SET archived_at=CURRENT_TIMESTAMP(3),version=version+1,updated_at=CURRENT_TIMESTAMP(3) WHERE id='"+one+"'::uuid");
        long active=scalar("SELECT count(*) FROM student_profile WHERE owner_teacher_id='"+teacherA+"'::uuid AND archived_at IS NULL");
        var page=body(a.send("GET","/students?page=0&pageSize=1",null,null,false));assertEquals(active,((Number)page.get("total")).longValue());
        var entries=(List<?>)page.get("items");assertEquals(1,entries.size());assertEquals(teacherA.toString(),((Map<?,?>)entries.getFirst()).get("ownerTeacherId"));
        var empty=body(a.send("GET","/students?page=999999&pageSize=1",null,null,false));assertEquals(List.of(),empty.get("items"));assertEquals(active,((Number)empty.get("total")).longValue());
        var all=body(a.send("GET","/students?includeArchived=true",null,null,false));assertEquals(active+1,((Number)all.get("total")).longValue());
        code(422,"VALIDATION_FAILED",a.send("GET","/students?pageSize=51",null,null,false));
        for(String query:List.of("unknown=1","page=0&page=1","includeArchived=1","page=1.2","sortBy=unknown","sortDir=up","q="+"a".repeat(41)))code(400,"MALFORMED_REQUEST",a.send("GET","/students?"+query,null,null,false));
        code(409,"STUDENT_ARCHIVED",a.send("PUT","/students/"+one+"/plan",plan("object-recognition"),"\"0\"",true));
    }

    @Test void virtualPlanGetDoesNotInsertAndOwnerIsHidden() throws Exception {
        var a=login(usernameA);var b=login(usernameB);String id=create(a,"Empty Plan");long before=count("learning_plan");
        var response=a.send("GET","/students/"+id+"/plan",null,null,false);assertEquals(200,response.statusCode());
        var empty=body(response);assertEquals(0,empty.get("version"));assertTrue(empty.containsKey("planId"));assertNull(empty.get("planId"));assertNull(empty.get("revisionId"));assertEquals(List.of(),empty.get("entries"));
        assertEquals("\"0\"",response.headers().firstValue("ETag").orElseThrow());assertEquals(before,count("learning_plan"));
        code(404,"RESOURCE_NOT_FOUND",b.send("GET","/students/"+id+"/plan",null,null,false));
        code(404,"RESOURCE_NOT_FOUND",b.send("PUT","/students/"+id+"/plan",plan("object-recognition"),"\"0\"",true));assertEquals(before,count("learning_plan"));
    }

    @Test void deniedObjectLookupDoesNotExtendIdleSessionButSuccessfulReadDoes() throws Exception {
        var a=login(usernameA);String hash=credentials.hash(a.cookie.split("=",2)[1]);
        execute("UPDATE browser_session SET created_at=CURRENT_TIMESTAMP(3)-INTERVAL '2 minutes',last_seen_at=CURRENT_TIMESTAMP(3)-INTERVAL '1 minute',expires_at=CURRENT_TIMESTAMP(3)+INTERVAL '7 hours 58 minutes' WHERE credential_hash='"+hash+"'");
        var before=lastSeen(hash);
        code(404,"RESOURCE_NOT_FOUND",a.send("GET","/students/"+UUID.randomUUID(),null,null,false));assertEquals(before,lastSeen(hash));
        assertEquals(200,a.send("GET","/activities",null,null,false).statusCode());assertTrue(lastSeen(hash).isAfter(before));
    }

    @Test void planReplaceRequiresVersionAndAppendsImmutableHistory() throws Exception {
        var a=login(usernameA);String id=create(a,"Revision Demo"),path="/students/"+id+"/plan";
        code(428,"PRECONDITION_REQUIRED",a.send("PUT",path,plan("object-recognition"),null,true));
        for(String tag:List.of("0","W/\"0\"","*","\"0\",\"1\"","\"999999999999999999999\""))code(400,"MALFORMED_REQUEST",a.send("PUT",path,plan("object-recognition"),tag,true));
        code(422,"VALIDATION_FAILED",a.send("PUT",path,"{\"entries\":[{\"activityId\":\"object-recognition\",\"activityVersion\":1},{\"activityId\":\"quantity-one-five\",\"activityVersion\":1},{\"activityId\":\"daily-sequences\",\"activityVersion\":1},{\"activityId\":\"everyday-communication\",\"activityVersion\":1}]}","\"0\"",true));
        code(422,"VALIDATION_FAILED",a.send("PUT",path,"{\"entries\":[{\"activityId\":\"object-recognition\",\"activityVersion\":1},{\"activityId\":\"object-recognition\",\"activityVersion\":2}]}","\"0\"",true));
        code(404,"ACTIVITY_NOT_FOUND",a.send("PUT",path,plan("missing"),"\"0\"",true));
        var first=a.send("PUT",path,plan("object-recognition"),"\"0\"",true);assertEquals(200,first.statusCode());assertEquals("\"1\"",first.headers().firstValue("ETag").orElseThrow());
        var saved=body(first);String planId=(String)saved.get("planId"),revision=(String)saved.get("revisionId");
        code(412,"VERSION_MISMATCH",a.send("PUT",path,plan("object-recognition"),"\"0\"",true));
        var next=body(a.send("PUT",path,plan("object-recognition"),"\"1\"",true));assertEquals(2,next.get("version"));assertEquals(planId,next.get("planId"));assertNotEquals(revision,next.get("revisionId"));
        var clearedRes=a.send("PUT",path,"{\"entries\":[]}","\"2\"",true);assertEquals(200,clearedRes.statusCode());assertEquals("\"3\"",clearedRes.headers().firstValue("ETag").orElseThrow());
        var cleared=body(clearedRes);assertEquals(3,cleared.get("version"));assertEquals(planId,cleared.get("planId"));assertEquals(List.of(),cleared.get("entries"));
        var readBack=body(a.send("GET",path,null,null,false));assertEquals(3,readBack.get("version"));assertEquals(List.of(),readBack.get("entries"));
        var tokenResp=a.send("POST","/classroom/pairing-tokens","{\"suggestedLabel\":\"Plan Clear Tablet\"}",null,true);assertEquals(201,tokenResp.statusCode());
        var kiosk=new State();kiosk.csrf=(String)body(kiosk.send("GET","/auth/csrf",null,null,false)).get("token");
        var pairResp=kiosk.send("POST","/kiosk/pair",json.writeValueAsString(Map.of("code",body(tokenResp).get("shortCode"),"deviceId",UUID.randomUUID().toString())),null,true);assertEquals(200,pairResp.statusCode());
        String classroomDeviceId=(String)body(pairResp).get("classroomDeviceId");
        code(409,"EMPTY_LEARNING_PLAN",a.send("POST","/classroom/devices/"+classroomDeviceId+"/assign",json.writeValueAsString(Map.of(
                "studentId",id,"contextId",UUID.randomUUID().toString())),null,true));
        assertEquals(3,scalar("SELECT count(*) FROM plan_revision WHERE plan_id='"+planId+"'::uuid"));
        assertEquals(1,scalar("SELECT revision_number FROM plan_revision WHERE id='"+revision+"'::uuid"));
        assertEquals(1,body(a.send("GET","/students/"+id,null,null,false)).get("version"));
    }

    @Test void concurrentInitialPutUsesIndependentSessionsAndRealStudentLockBarrier() throws Exception {
        var a=login(usernameA);var second=login(usernameA);assertNotEquals(a.cookie,second.cookie);String id=create(a,"Concurrent Plan");
        var executor=Executors.newFixedThreadPool(2);Future<HttpResponse<String>> one=null,two=null;
        try(var blocker=database.getConnection()){
            blocker.setAutoCommit(false);
            try(var stmt=blocker.createStatement()){stmt.execute("SELECT id FROM student_profile WHERE id='"+id+"'::uuid FOR UPDATE");}
            try{
                String path="/students/"+id+"/plan";one=executor.submit(()->a.send("PUT",path,plan("object-recognition"),"\"0\"",true));
                two=executor.submit(()->second.send("PUT",path,plan("quantity-one-five"),"\"0\"",true));
                long deadline=System.nanoTime()+TimeUnit.SECONDS.toNanos(8);long waiting=0;
                while(System.nanoTime()<deadline){waiting=scalar("SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%student_profile%'");if(waiting>=2)break;Thread.sleep(25);}
                assertTrue(waiting>=2,"Both independent requests must be observed waiting on the real database lock");
            }finally{blocker.commit();}
            var r1=one.get(15,TimeUnit.SECONDS);var r2=two.get(15,TimeUnit.SECONDS);
            assertEquals(List.of(200,412),java.util.stream.Stream.of(r1.statusCode(),r2.statusCode()).sorted().toList());
            assertEquals(1,scalar("SELECT count(*) FROM learning_plan WHERE student_id='"+id+"'::uuid AND version=1"));
            assertEquals(1,scalar("SELECT count(*) FROM plan_revision r JOIN learning_plan p ON p.id=r.plan_id WHERE p.student_id='"+id+"'::uuid"));
        }finally{executor.shutdownNow();}
    }

    @Test void realEntryInsertFailureRollsBackInitialPlanRevisionAndPointer() throws Exception {
        var a=login(usernameA);String id=create(a,"Rollback Plan"),suffix=UUID.randomUUID().toString().replace("-","");String name="b5_fail_"+suffix;
        execute("CREATE FUNCTION "+name+"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF EXISTS(SELECT 1 FROM plan_revision r JOIN learning_plan p ON p.id=r.plan_id WHERE r.id=NEW.plan_revision_id AND p.student_id='"+id+"'::uuid) THEN RAISE EXCEPTION 'Injected plan entry failure'; END IF; RETURN NEW; END $$");
        try{
            execute("CREATE TRIGGER "+name+" BEFORE INSERT ON plan_entry FOR EACH ROW EXECUTE FUNCTION "+name+"()");
            try{code(500,"INTERNAL_ERROR",a.send("PUT","/students/"+id+"/plan",plan("object-recognition"),"\"0\"",true));}
            finally{execute("DROP TRIGGER "+name+" ON plan_entry");}
        }finally{execute("DROP FUNCTION "+name+"()");}
        assertEquals(0,scalar("SELECT count(*) FROM learning_plan WHERE student_id='"+id+"'::uuid"));
        assertEquals(0,scalar("SELECT count(*) FROM plan_revision r LEFT JOIN learning_plan p ON p.id=r.plan_id WHERE p.id IS NULL"));
        assertEquals(0,body(a.send("GET","/students/"+id+"/plan",null,null,false)).get("version"));
    }

    @Test void catalogAndPreviewRoundTripActualDefinitionsWithoutDomainWrites() throws Exception {
        var a=login(usernameA);var before=fingerprints();var response=a.send("GET","/activities",null,null,false);assertEquals(200,response.statusCode());
        var items=(List<?>)body(response).get("items");assertEquals(scalar("SELECT count(*) FROM activity_version WHERE catalog_status='ACTIVE'"),items.size());
        var keys=new HashSet<String>();for(Object value:items){var item=(Map<?,?>)value;assertTrue(keys.add(item.get("id")+"/"+item.get("version")));assertNotNull(item.get("availableLocales"));}
        var storedKeys=new HashSet<String>();try(var c=database.getConnection();var s=c.createStatement();var r=s.executeQuery("SELECT activity_id,version FROM activity_version WHERE catalog_status='ACTIVE'")){while(r.next())storedKeys.add(r.getString(1)+"/"+r.getInt(2));}assertEquals(storedKeys,keys);
        assertEquals(5,definitions.stream().filter(d->{var key=codec.read(d).key();return keys.contains(key.id()+"/"+key.version());}).count());
        assertFalse(keys.contains("asas-komunikasi-ms/1"));
        for(String definition:definitions){var expected=codec.read(definition);var preview=a.send("GET","/activities/"+expected.key().id()+"/versions/1",null,null,false);
            assertEquals(200,preview.statusCode());assertEquals(codec.write(expected),codec.write(codec.read(preview.body())));}
        assertEquals(before,fingerprints());code(404,"ACTIVITY_NOT_FOUND",a.send("GET","/activities/absent/versions/1",null,null,false));
        code(400,"MALFORMED_REQUEST",a.send("GET","/activities/object-recognition/versions/0",null,null,false));
    }

    @Test void controlledSeedReplaysDoNotOverwriteAndConflictsRollBackWholeBatch(){
        assertDoesNotThrow(()->{var before=fingerprints();assertEquals(6,content.seedContent(definitions,true));assertEquals(6,content.seedContent(definitions,false));assertEquals(before,fingerprints());});
        var original=codec.read(definitions.getFirst());String newId="seed-"+UUID.randomUUID();
        String added=definition(original,new ActivityKeyVO(newId,1),original.title(),original.resources());
        assertEquals(1,content.seedContent(List.of(added),true));assertDoesNotThrow(()->assertEquals(0,scalar("SELECT count(*) FROM activity_version WHERE activity_id='"+newId+"'")));
        String batchConflict=definition(original,new ActivityKeyVO(newId,1),"Changed batch title",original.resources());
        assertEquals("CONTENT_VERSION_CONFLICT",assertThrows(BusinessException.class,()->content.seedContent(List.of(added,batchConflict),true)).code());
        String conflict=definition(original,original.key(),"Changed immutable title",original.resources());
        assertEquals("CONTENT_VERSION_CONFLICT",assertThrows(BusinessException.class,()->content.seedContent(List.of(added,conflict),false)).code());
        assertDoesNotThrow(()->assertEquals(0,scalar("SELECT count(*) FROM activity_version WHERE activity_id='"+newId+"'")));
        var corrupted=new ArrayList<>(original.resources());var first=corrupted.getFirst();corrupted.set(0,new ContentResourceVO(first.url(),"f".repeat(64),first.bytes(),first.mediaType()));
        String bad=definition(original,new ActivityKeyVO(newId,1),original.title(),corrupted);
        assertEquals("VALIDATION_FAILED",assertThrows(BusinessException.class,()->content.seedContent(List.of(bad),false)).code());
    }

    @Test void actualV3JsonbAndCompositeForeignKeysRejectInvalidStorage() throws Exception {
        assertEquals(1,scalar("SELECT count(*) FROM flyway_schema_history WHERE version='3' AND success"));
        assertEquals(6,scalar("SELECT count(*) FROM activity_version WHERE version=1 AND activity_id IN ('object-recognition','quantity-one-five','daily-sequences','everyday-communication','social-greetings','asas-komunikasi-ms') AND jsonb_typeof(definition_json)='object'"));
        assertEquals(0,scalar("SELECT count(*) FROM activity_version WHERE jsonb_typeof(definition_json) IS DISTINCT FROM 'object'"));
        try(var connection=database.getConnection()){
            connection.setAutoCommit(false);
            try(var statement=connection.createStatement()){
                SQLException bad=assertThrows(SQLException.class,()->statement.execute("INSERT INTO activity_version VALUES ('invalid-"+UUID.randomUUID()+"',1,'FUTURE_ENGINE',1,'en','Invalid',1,'\"string\"'::jsonb,'"+"0".repeat(64)+"',CURRENT_TIMESTAMP(3))"));
                assertEquals("23514",bad.getSQLState());
            }finally{connection.rollback();}
        }
        var a=login(usernameA);String one=create(a,"FK One"),two=create(a,"FK Two");var p1=body(a.send("PUT","/students/"+one+"/plan",plan("object-recognition"),"\"0\"",true));
        var p2=body(a.send("PUT","/students/"+two+"/plan",plan("object-recognition"),"\"0\"",true));
        try(var connection=database.getConnection()){
            connection.setAutoCommit(false);
            try(var statement=connection.createStatement()){
                SQLException bad=assertThrows(SQLException.class,()->statement.execute("UPDATE learning_plan SET current_revision_id='"+p2.get("revisionId")+"'::uuid WHERE id='"+p1.get("planId")+"'::uuid"));assertEquals("23503",bad.getSQLState());
            }finally{connection.rollback();}
        }
    }

    private String definition(ActivityVersionAggregate original,ActivityKeyVO key,String title,List<ContentResourceVO> resources){
        var value=new ActivityVersionAggregate(key,title,original.type(),original.schemaVersion(),original.locale(),original.items(),resources,"0".repeat(64));
        return codec.write(new ActivityVersionAggregate(key,title,value.type(),value.schemaVersion(),value.locale(),value.items(),resources,codec.digest(value)));
    }
    private String draft(String alias){return json.writeValueAsString(Map.of("alias",alias,"avatarKey","AVATAR_1","settings",Map.of("optionCount",3,"soundEnabled",false,"celebrationEnabled",false,"rewardKind","STAR")));}
    private String plan(String activity){return json.writeValueAsString(Map.of("entries",List.of(Map.of("activityId",activity,"activityVersion",1))));}
    private String create(State state,String alias) throws Exception {var response=state.send("POST","/students",draft(alias),null,true);assertEquals(201,response.statusCode());return (String)body(response).get("id");}
    private Map<?,?> body(HttpResponse<String> response){return json.readValue(response.body(),Map.class);}
    private void code(int status,String code,HttpResponse<String> response){assertEquals(status,response.statusCode());assertEquals(code,body(response).get("code"));assertEquals("no-store",response.headers().firstValue("Cache-Control").orElseThrow());}
    private long count(String table) throws Exception {return scalar("SELECT count(*) FROM "+table);}
    private long scalar(String query) throws Exception {try(var c=database.getConnection();var s=c.createStatement();var r=s.executeQuery(query)){assertTrue(r.next());return r.getLong(1);}}
    private void execute(String query) throws Exception {try(var c=database.getConnection();var s=c.createStatement()){s.execute(query);}}
    private java.time.Instant lastSeen(String hash) throws Exception {
        try(var c=database.getConnection();var s=c.createStatement();var r=s.executeQuery("SELECT last_seen_at FROM browser_session WHERE credential_hash='"+hash+"'")){
            assertTrue(r.next());return r.getTimestamp(1).toInstant();
        }
    }
    private Map<String,String> fingerprints() throws Exception {
        var result=new TreeMap<String,String>();for(String table:List.of("student_profile","activity_version","learning_plan","plan_revision","plan_entry")){
            try(var c=database.getConnection();var s=c.createStatement();var r=s.executeQuery("SELECT md5(COALESCE(string_agg(to_jsonb(t)::text,'' ORDER BY to_jsonb(t)::text),'')) FROM "+table+" t")){assertTrue(r.next());result.put(table,r.getString(1));}}
        return result;
    }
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
