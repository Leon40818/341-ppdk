package edu.usm.ppdk.test.integration;

import edu.usm.ppdk.api.dto.TeacherSeedRequestDTO;
import edu.usm.ppdk.cases.identity.IIdentitySeedCase;
import edu.usm.ppdk.cases.curriculum.ICurriculumSeedCase;
import edu.usm.ppdk.domain.curriculum.model.aggregate.ActivityVersionAggregate;
import edu.usm.ppdk.domain.curriculum.model.valobj.ActivityKeyVO;
import edu.usm.ppdk.domain.identity.adapter.port.ICredentialPort;
import edu.usm.ppdk.infrastructure.adapter.port.ActivityDefinitionCodec;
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

/** 档案HTTP生命周期与冻结交接使用真实PG/HTTPS，竞争使用独立会话和实际行锁屏障。 */
@EnabledIfEnvironmentVariable(named="SERVICE_DB_IT",matches="true")
@ActiveProfiles({"test","db"})
@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT,properties={
        "server.ssl.enabled=${PPDK_HTTPS_IT:false}","server.ssl.key-store=${PPDK_TEST_KEYSTORE:}",
        "server.ssl.key-store-password=${PPDK_TEST_KEYSTORE_PASSWORD:}","server.ssl.key-store-type=PKCS12"})
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ProfileLifecycleHttpTest {
    @LocalServerPort int port;
    @Autowired IIdentitySeedCase identities;
    @Autowired ICurriculumSeedCase content;
    @Autowired ActivityDefinitionCodec codec;
    @Autowired DataSource database;
    @Autowired ICredentialPort credentials;
    final JsonMapper json=JsonMapper.builder().build();
    final UUID teacherA=UUID.randomUUID(),teacherB=UUID.randomUUID();
    final String usernameA="profile-"+teacherA,usernameB="profile-"+teacherB,password="test-only-"+UUID.randomUUID();
    HttpClient client;String base;List<String> definitions;

    @BeforeAll void setup() throws Exception {
        identities.seedTeachers(List.of(new TeacherSeedRequestDTO(teacherA,usernameA,password),new TeacherSeedRequestDTO(teacherB,usernameB,password)));
        try(var input=getClass().getClassLoader().getResourceAsStream("seed/activities.json")){
            definitions=((List<?>)json.readValue(input,Map.class).get("activities")).stream().map(json::writeValueAsString).toList();
        }
        assertEquals(6,content.seedContent(definitions,false));
        boolean tls="true".equals(System.getenv("PPDK_HTTPS_IT"));var builder=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5));
        if(tls){
            var trust=KeyStore.getInstance(KeyStore.getDefaultType());trust.load(null,null);
            try(var input=Files.newInputStream(Path.of(System.getenv("PPDK_TEST_CA")))){trust.setCertificateEntry("local-test-ca",CertificateFactory.getInstance("X.509").generateCertificate(input));}
            var factory=TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());factory.init(trust);
            var ssl=SSLContext.getInstance("TLS");ssl.init(null,factory.getTrustManagers(),null);builder.sslContext(ssl);
        }
        client=builder.build();base=(tls?"https":"http")+"://127.0.0.1:"+port+"/api/v1";
    }
    @AfterAll void close(){if(client!=null)client.close();}

    @Test void partialFieldsFullSettingsAndUnicodePersistButLegalNoopDoesNotUpdateRow() throws Exception {
        var a=login(usernameA);String id=create(a,"Profile Demo"),path="/students/"+id;
        String alias="\uD83D\uDE00".repeat(40);
        var edited=a.send("PATCH",path,json.writeValueAsString(Map.of("alias"," "+alias+" ","avatarKey","AVATAR_2","settings",settings(2,true,true,"LEAF"))),"\"1\"",true);
        assertEquals(200,edited.statusCode());assertEquals("\"2\"",edited.headers().firstValue("ETag").orElseThrow());var value=body(edited);
        assertEquals(Set.of("id","ownerTeacherId","alias","avatarKey","settings","archived","version"),value.keySet());assertEquals(alias,value.get("alias"));assertEquals(expectedSettings(2,true,true,"LEAF","en"),value.get("settings"));assertEquals("AVATAR_2",value.get("avatarKey"));assertEquals(teacherA.toString(),value.get("ownerTeacherId"));
        String before=profileRow(id);
        var same=a.send("PATCH",path,json.writeValueAsString(Map.of("alias",alias,"avatarKey","AVATAR_2","settings",settings(2,true,true,"LEAF"))),"\"2\"",true);
        assertEquals(200,same.statusCode());assertEquals(value,body(same));assertEquals("\"2\"",same.headers().firstValue("ETag").orElseThrow());assertEquals(before,profileRow(id));
        var avatar=a.send("PATCH",path,"{\"avatarKey\":\"AVATAR_1\"}","\"2\"",true);assertEquals(200,avatar.statusCode());assertEquals(3,body(avatar).get("version"));assertEquals(alias,body(avatar).get("alias"));assertEquals(value.get("settings"),body(avatar).get("settings"));
        assertEquals(body(avatar),body(a.send("GET",path,null,null,false)));
    }

    @Test void strictPatchAndVersionFailuresLeaveProfileAndSessionUntouched() throws Exception {
        var a=login(usernameA);String id=create(a,"Input Demo"),path="/students/"+id;String before=profileRow(id);
        code(428,"PRECONDITION_REQUIRED",a.send("PATCH",path,"{\"alias\":\"Next\"}",null,true));
        for(String tag:List.of("1","W/\"1\"","*","\"1\",\"2\"","\"-1\"","\"999999999999999999999\""))code(400,"MALFORMED_REQUEST",a.send("PATCH",path,"{\"alias\":\"Next\"}",tag,true));
        code(412,"VERSION_MISMATCH",a.send("PATCH",path,"{\"alias\":\"Input Demo\"}","\"0\"",true));
        for(String patch:List.of("{}","{\"alias\":null}","{\"alias\":\" \"}","{\"alias\":\"\\u3000\"}","{\"alias\":17}",json.writeValueAsString(Map.of("alias","\uD83D\uDE00".repeat(41))),"{\"alias\":\"a\\u0000b\"}","{\"alias\":\"\\ud800\"}","{\"avatarKey\":null}","{\"avatarKey\":\"AVATAR_3\"}","{\"avatarKey\":\"AVATAR_4\"}","{\"settings\":null}","{\"settings\":{\"optionCount\":2}}","{\"settings\":{\"optionCount\":2.0,\"soundEnabled\":false,\"celebrationEnabled\":false,\"rewardKind\":\"STAR\"}}","{\"settings\":{\"optionCount\":2,\"soundEnabled\":\"false\",\"celebrationEnabled\":false,\"rewardKind\":\"STAR\"}}",json.writeValueAsString(Map.of("settings",settings(4,false,false,"STAR"))),json.writeValueAsString(Map.of("settings",settings(2,false,false,"FUTURE"))),"{\"archived\":false}","{\"archived\":null}","{\"archived\":\"true\"}","{\"ownerTeacherId\":\""+teacherB+"\"}","{\"version\":1}")) {
            var response=a.send("PATCH",path,patch,"\"1\"",true);code(422,"VALIDATION_FAILED",response);assertFalse(((List<?>)body(response).get("fieldErrors")).isEmpty());
        }
        var badAvatar=a.send("PATCH",path,"{\"avatarKey\":\"AVATAR_3\"}","\"1\"",true);
        code(422,"VALIDATION_FAILED",badAvatar);
        assertEquals("avatarKey",((Map<?,?>)((List<?>)body(badAvatar).get("fieldErrors")).getFirst()).get("path"));
        var badReward=a.send("PATCH",path,json.writeValueAsString(Map.of("settings",settings(2,false,false,"FUTURE"))),"\"1\"",true);
        code(422,"VALIDATION_FAILED",badReward);
        assertEquals("settings.rewardKind",((Map<?,?>)((List<?>)body(badReward).get("fieldErrors")).getFirst()).get("path"));
        code(400,"MALFORMED_REQUEST",a.send("PATCH",path,"{\"alias\":\"A\",\"alias\":\"B\"}","\"1\"",true));
        code(400,"MALFORMED_REQUEST",a.send("PATCH",path+"?unknown=1","{\"alias\":\"Next\"}","\"1\"",true));
        code(413,"PAYLOAD_TOO_LARGE",a.send("PATCH",path,json.writeValueAsString(Map.of("alias","x".repeat(65536))),"\"1\"",true));
        code(403,"CSRF_INVALID",a.send("PATCH",path,"{\"alias\":\"Next\"}","\"1\"",false));
        assertEquals(before,profileRow(id));
        String hash=credentials.hash(a.cookie.split("=",2)[1]);execute("UPDATE browser_session SET last_seen_at=created_at WHERE credential_hash='"+hash+"'");String seen=sessionRow(hash);
        code(412,"VERSION_MISMATCH",a.send("PATCH",path,"{\"alias\":\"Next\"}","\"0\"",true));assertEquals(seen,sessionRow(hash));
    }

    @Test void originalOwnerAndCurrentRoleAreRequiredForPatch() throws Exception {
        var f=prepared(usernameA);var b=login(usernameB);String path="/students/"+f.student,before=profileRow(f.student);
        code(404,"RESOURCE_NOT_FOUND",b.send("PATCH",path,"{\"alias\":\"Other\"}","\"1\"",true));
        code(404,"RESOURCE_NOT_FOUND",f.owner.send("PATCH","/students/"+UUID.randomUUID(),"{\"alias\":\"Missing\"}","\"1\"",true));
        var anonymous=new State();code(401,"AUTH_REQUIRED",anonymous.send("PATCH",path,"{\"alias\":\"Anonymous\"}","\"1\"",true));
        activate(f);code(403,"ROLE_FORBIDDEN",f.kiosk.send("PATCH",path,"{\"alias\":\"Kiosk\"}","\"1\"",true));assertEquals(before,profileRow(f.student));
    }

    @Test void noopPreservesPreparedActivationButChangedProfileMakesItStaleAndAutoClearsTabletWithoutMutatingBundle() throws Exception {
        var unchanged=prepared(usernameA);String path="/students/"+unchanged.student;
        assertEquals(200,unchanged.owner.send("PATCH",path,"{\"alias\":\"Context Demo\"}","\"1\"",true).statusCode());activate(unchanged);
        var f=prepared(usernameA);var next=f.owner.send("PATCH","/students/"+f.student,json.writeValueAsString(Map.of("settings",settings(2,true,true,"LEAF"))),"\"1\"",true);assertEquals(200,next.statusCode());
        // BR-38: Kiosk activation rejects stale PREPARED context (409 CONTEXT_STALE), auto-closes it (activatedAt=null), and returns tablet to Standby
        code(409,"CONTEXT_STALE",f.kiosk.send("POST","/kiosk/contexts/"+f.context+"/activate",activation(f),null,true));
        var autoClosed=body(f.owner.send("GET","/learning-contexts/"+f.context,null,null,false));
        assertEquals("CLOSED",autoClosed.get("status"));assertNull(autoClosed.get("activatedAt"));
        assertEquals(f.bundle,body(f.owner.send("GET","/learning-contexts/"+f.context+"/bundle",null,null,false)));
        assertEquals("TEACHER",body(f.owner.send("GET","/auth/session",null,null,false)).get("mode"));
        // Same tablet is immediately back on Standby and accepts a fresh dispatch with the updated LEAF settings
        String id=UUID.randomUUID().toString();
        var result=f.owner.send("POST","/classroom/devices/"+f.classroomDevice+"/assign",json.writeValueAsString(Map.of("studentId",f.student,"contextId",id)),null,true);assertEquals(201,result.statusCode());
        var bundle=body(f.owner.send("GET","/learning-contexts/"+id+"/bundle",null,null,false));assertEquals(expectedSettings(2,true,true,"LEAF","en"),bundle.get("settings"));
    }

    @Test void planEditInvalidatesPreparedAutoClearsTabletAndRetainsOldRevisionAndFrozenBundle() throws Exception {
        var f=prepared(usernameA);var old=body(f.owner.send("GET","/students/"+f.student+"/plan",null,null,false));String revision=revisionRow((String)old.get("revisionId"));
        var saved=f.owner.send("PUT","/students/"+f.student+"/plan",plan("quantity-one-five"),"\"1\"",true);assertEquals(200,saved.statusCode());assertEquals(2,body(saved).get("version"));assertEquals(revision,revisionRow((String)old.get("revisionId")));
        code(409,"CONTEXT_STALE",f.kiosk.send("POST","/kiosk/contexts/"+f.context+"/activate",activation(f),null,true));
        var autoClosed=body(f.owner.send("GET","/learning-contexts/"+f.context,null,null,false));
        assertEquals("CLOSED",autoClosed.get("status"));assertNull(autoClosed.get("activatedAt"));
        assertEquals(f.bundle,body(f.owner.send("GET","/learning-contexts/"+f.context+"/bundle",null,null,false)));
    }

    @Test void archiveIsIrreversibleAndRepeatedCurrentVersionIsNoopWhileHistoryRemainsReadable() throws Exception {
        var a=login(usernameA);String id=create(a,"Archive Demo"),path="/students/"+id;var oldPlan=body(a.send("PUT",path+"/plan",plan("object-recognition"),"\"0\"",true));
        var first=a.send("PATCH",path,"{\"alias\":\"Archived Demo\",\"archived\":true}","\"1\"",true);assertEquals(200,first.statusCode());assertEquals(true,body(first).get("archived"));assertEquals(2,body(first).get("version"));assertEquals("Archived Demo",body(first).get("alias"));String before=profileRow(id);
        var again=a.send("PATCH",path,"{\"archived\":true}","\"2\"",true);assertEquals(200,again.statusCode());assertEquals(body(first),body(again));assertEquals(before,profileRow(id));
        code(412,"VERSION_MISMATCH",a.send("PATCH",path,"{\"archived\":true}","\"1\"",true));code(422,"VALIDATION_FAILED",a.send("PATCH",path,"{\"archived\":false}","\"2\"",true));
        for(String patch:List.of("{\"alias\":\"Archived Demo\"}","{\"avatarKey\":\"AVATAR_1\"}",json.writeValueAsString(Map.of("settings",settings(3,false,false,"STAR")))))code(409,"STUDENT_ARCHIVED",a.send("PATCH",path,patch,"\"2\"",true));
        assertEquals(body(first),body(a.send("GET",path,null,null,false)));assertEquals(oldPlan,body(a.send("GET",path+"/plan",null,null,false)));
        var active=(List<?>)body(a.send("GET","/students?pageSize=50",null,null,false)).get("items");assertTrue(active.stream().noneMatch(v->id.equals(((Map<?,?>)v).get("id"))));
        var all=(List<?>)body(a.send("GET","/students?includeArchived=true&pageSize=50",null,null,false)).get("items");assertTrue(all.stream().anyMatch(v->id.equals(((Map<?,?>)v).get("id"))));
        code(409,"STUDENT_ARCHIVED",a.send("PUT",path+"/plan",plan("quantity-one-five"),"\"1\"",true));assertEquals(before,profileRow(id));
    }

    @Test void archivedActiveContextStaysOpenAndFrozenLearnerAndOwnerUploadsStillWork() throws Exception {
        var f=prepared(usernameA);activate(f);var owner=f.owner;String context=contextRow(f.context);
        assertEquals(200,owner.send("PATCH","/students/"+f.student,json.writeValueAsString(Map.of("settings",settings(2,true,true,"LEAF"))),"\"1\"",true).statusCode());
        assertEquals(200,owner.send("PATCH","/students/"+f.student,"{\"archived\":true}","\"2\"",true).statusCode());assertEquals(context,contextRow(f.context));
        code(409,"STUDENT_ARCHIVED",owner.send("PUT","/students/"+f.student+"/plan",plan("object-recognition"),"\"1\"",true));
        String standbyTablet=pairStandbyDevice(owner);
        code(409,"STUDENT_ARCHIVED",owner.send("POST","/classroom/devices/"+standbyTablet+"/assign",json.writeValueAsString(Map.of("studentId",f.student,"contextId",UUID.randomUUID().toString())),null,true));
        assertEquals(f.bundle,body(f.kiosk.send("GET","/learning-contexts/"+f.context+"/bundle",null,null,false)));
        var payload=payload(f);String attempt=(String)payload.get("attemptId");var accepted=f.kiosk.send("PUT","/attempts/"+attempt,json.writeValueAsString(payload),null,true);assertEquals(201,accepted.statusCode());assertEquals("STAR",body(accepted).get("rewardKind"));assertEquals(1,scalar("SELECT count(*) FROM reward_grant WHERE attempt_id='"+attempt+"'::uuid"));
        assertEquals(204,owner.send("DELETE","/classroom/devices/"+f.classroomDevice,null,null,true).statusCode());code(401,"AUTH_REQUIRED",f.kiosk.send("PUT","/attempts/"+attempt,json.writeValueAsString(payload),null,true));
        payload.put("attemptId",UUID.randomUUID().toString());var history=owner.send("PUT","/attempts/"+payload.get("attemptId"),json.writeValueAsString(payload),null,true);assertEquals(201,history.statusCode());assertEquals("STAR",body(history).get("rewardKind"));
        var detail=body(owner.send("GET","/attempts/"+attempt,null,null,false));assertEquals(f.bundle,detail.get("bundle"));assertEquals(expectedSettings(3,false,false,"STAR","en"),detail.get("settings"));assertEquals(1,scalar("SELECT count(*) FROM student_profile WHERE id='"+f.student+"'::uuid AND archived_at IS NOT NULL"));
    }

    @Test void updateFaultRollsBackProfileAndSessionThenSameVersionCanSucceed() throws Exception {
        var a=login(usernameA);String id=create(a,"Rollback Demo"),before=profileRow(id),hash=credentials.hash(a.cookie.split("=",2)[1]);execute("UPDATE browser_session SET last_seen_at=created_at WHERE credential_hash='"+hash+"'");String seen=sessionRow(hash),name="b10_fail_"+UUID.randomUUID().toString().replace("-","");
        execute("CREATE FUNCTION "+name+"() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.id='"+id+"'::uuid THEN RAISE EXCEPTION 'Owned profile write failure'; END IF; RETURN NEW; END $$");
        try{execute("CREATE TRIGGER "+name+" BEFORE UPDATE ON student_profile FOR EACH ROW EXECUTE FUNCTION "+name+"()");
            try{code(500,"INTERNAL_ERROR",a.send("PATCH","/students/"+id,"{\"alias\":\"Committed Later\"}","\"1\"",true));assertEquals(before,profileRow(id));assertEquals(seen,sessionRow(hash));}
            finally{execute("DROP TRIGGER "+name+" ON student_profile");}
        }finally{execute("DROP FUNCTION "+name+"()");}
        var after=a.send("PATCH","/students/"+id,"{\"alias\":\"Committed Later\"}","\"1\"",true);assertEquals(200,after.statusCode());assertEquals(2,body(after).get("version"));
    }

    @Test void independentTeacherSessionsCompeteOnExistingProfileVersionWithoutLostUpdate() throws Exception {
        var one=login(usernameA);var two=login(usernameA);String id=create(one,"Concurrent Demo");var executor=Executors.newFixedThreadPool(2);
        try(var blocker=database.getConnection()) {blocker.setAutoCommit(false);try(var s=blocker.createStatement()){s.execute("SELECT id FROM student_profile WHERE id='"+id+"'::uuid FOR UPDATE");}
            Future<HttpResponse<String>> a=null,b=null;
            try{a=executor.submit(()->one.send("PATCH","/students/"+id,"{\"alias\":\"First Writer\"}","\"1\"",true));b=executor.submit(()->two.send("PATCH","/students/"+id,"{\"alias\":\"Second Writer\"}","\"1\"",true));waitForStudentLocks();}finally{blocker.commit();}
            var r1=a.get(15,TimeUnit.SECONDS);var r2=b.get(15,TimeUnit.SECONDS);assertEquals(List.of(200,412),java.util.stream.Stream.of(r1.statusCode(),r2.statusCode()).sorted().toList());var winner=r1.statusCode()==200?r1:r2;code(412,"VERSION_MISMATCH",r1.statusCode()==412?r1:r2);assertEquals(2,body(winner).get("version"));assertEquals(body(winner),body(one.send("GET","/students/"+id,null,null,false)));
        }finally{executor.shutdownNow();}
    }

    @Test void competingExistingPlanEditsAppendOneRevisionAndKeepPriorHistory() throws Exception {
        var one=login(usernameA);var two=login(usernameA);String id=create(one,"Plan Race");var first=body(one.send("PUT","/students/"+id+"/plan",plan("object-recognition"),"\"0\"",true));String revision=revisionRow((String)first.get("revisionId"));var executor=Executors.newFixedThreadPool(2);
        try(var blocker=database.getConnection()){blocker.setAutoCommit(false);try(var s=blocker.createStatement()){s.execute("SELECT id FROM student_profile WHERE id='"+id+"'::uuid FOR UPDATE");}
            Future<HttpResponse<String>> a=null,b=null;
            try{a=executor.submit(()->one.send("PUT","/students/"+id+"/plan",plan("quantity-one-five"),"\"1\"",true));b=executor.submit(()->two.send("PUT","/students/"+id+"/plan",plan("daily-sequences"),"\"1\"",true));waitForStudentLocks();}finally{blocker.commit();}
            var r1=a.get(15,TimeUnit.SECONDS);var r2=b.get(15,TimeUnit.SECONDS);assertEquals(List.of(200,412),java.util.stream.Stream.of(r1.statusCode(),r2.statusCode()).sorted().toList());code(412,"VERSION_MISMATCH",r1.statusCode()==412?r1:r2);assertEquals(2,body(r1.statusCode()==200?r1:r2).get("version"));assertEquals(revision,revisionRow((String)first.get("revisionId")));assertEquals(2,scalar("SELECT count(*) FROM plan_revision WHERE plan_id='"+first.get("planId")+"'::uuid"));
        }finally{executor.shutdownNow();}
    }

    @Test void duplicateActivityAcrossTwoActuallyLoadedVersionsIsRejectedWithoutPlanWrite() throws Exception {
        var original=codec.read(definitions.getFirst());String id="b10-"+UUID.randomUUID();var temporary=new ArrayList<String>();
        for(int version=1;version<=2;version++) {var value=new ActivityVersionAggregate(new ActivityKeyVO(id,version),original.title(),original.type(),original.schemaVersion(),original.locale(),original.items(),original.resources(),"0".repeat(64));temporary.add(codec.write(new ActivityVersionAggregate(value.key(),value.title(),value.type(),value.schemaVersion(),value.locale(),value.items(),value.resources(),codec.digest(value))));}
        assertEquals(2,content.seedContent(temporary,false));
        try{var a=login(usernameA);String student=create(a,"Duplicate Versions");String patch=json.writeValueAsString(Map.of("entries",List.of(Map.of("activityId",id,"activityVersion",1),Map.of("activityId",id,"activityVersion",2))));
            code(422,"VALIDATION_FAILED",a.send("PUT","/students/"+student+"/plan",patch,"\"0\"",true));assertEquals(0,scalar("SELECT count(*) FROM learning_plan WHERE student_id='"+student+"'::uuid"));
            var plan=body(a.send("GET","/students/"+student+"/plan",null,null,false));assertEquals(0,plan.get("version"));assertEquals(List.of(),plan.get("entries"));
        }finally{assertEquals(0,scalar("SELECT count(*) FROM plan_entry WHERE activity_id='"+id+"'"));execute("DELETE FROM activity_version WHERE activity_id='"+id+"'");}
    }

    private Fixture prepared(String username) throws Exception {
        var a=login(username);ensureDeviceHeadroom(a);
        String student=create(a,"Context Demo");body(a.send("PUT","/students/"+student+"/plan",plan("object-recognition"),"\"0\"",true));
        String context=UUID.randomUUID().toString(),device=UUID.randomUUID().toString();
        var tokenResp=a.send("POST","/classroom/pairing-tokens","{\"suggestedLabel\":\"Profile Tablet\"}",null,true);assertEquals(201,tokenResp.statusCode());
        var kiosk=new State();kiosk.csrf=(String)body(kiosk.send("GET","/auth/csrf",null,null,false)).get("token");
        var pairResp=kiosk.send("POST","/kiosk/pair",json.writeValueAsString(Map.of("code",body(tokenResp).get("shortCode"),"deviceId",device)),null,true);assertEquals(200,pairResp.statusCode());
        kiosk.csrf=(String)body(kiosk.send("GET","/auth/csrf",null,null,false)).get("token");
        String classroomDevice=(String)body(pairResp).get("classroomDeviceId");
        var assigned=a.send("POST","/classroom/devices/"+classroomDevice+"/assign",json.writeValueAsString(Map.of("studentId",student,"contextId",context)),null,true);assertEquals(201,assigned.statusCode());
        String digest=(String)((Map<?,?>)body(assigned).get("context")).get("bundleDigest");
        var bundle=body(a.send("GET","/learning-contexts/"+context+"/bundle",null,null,false));
        return new Fixture(a,kiosk,student,context,device,classroomDevice,digest,bundle);
    }
    private String pairStandbyDevice(State owner) throws Exception {
        ensureDeviceHeadroom(owner);
        var tokenResp=owner.send("POST","/classroom/pairing-tokens","{\"suggestedLabel\":\"Standby Tablet\"}",null,true);assertEquals(201,tokenResp.statusCode());
        var kiosk=new State();kiosk.csrf=(String)body(kiosk.send("GET","/auth/csrf",null,null,false)).get("token");
        var pairResp=kiosk.send("POST","/kiosk/pair",json.writeValueAsString(Map.of("code",body(tokenResp).get("shortCode"),"deviceId",UUID.randomUUID().toString())),null,true);assertEquals(200,pairResp.statusCode());
        return (String)body(pairResp).get("classroomDeviceId");
    }
    private void ensureDeviceHeadroom(State owner) throws Exception {
        var items=(List<?>)body(owner.send("GET","/classroom/devices",null,null,false)).get("devices");
        while(items.size()>=7){
            String oldest=(String)((Map<?,?>)items.getFirst()).get("classroomDeviceId");
            assertEquals(204,owner.send("DELETE","/classroom/devices/"+oldest,null,null,true).statusCode());
            items=(List<?>)body(owner.send("GET","/classroom/devices",null,null,false)).get("devices");
        }
    }
    private record Fixture(State owner,State kiosk,String student,String context,String device,String classroomDevice,String digest,Map<?,?> bundle) { }
    private void activate(Fixture f) throws Exception {assertEquals(200,f.kiosk.send("POST","/kiosk/contexts/"+f.context+"/activate",activation(f),null,true).statusCode());}
    private String activation(Fixture f){return json.writeValueAsString(Map.of("bundleDigest",f.digest));}
    private Map<String,Object> payload(Fixture f) throws Exception {try(var input=getClass().getClassLoader().getResourceAsStream("evidence-fixtures/golden-attempts.json")){var cases=(List<?>)json.readValue(input,Map.class).get("cases");var source=(Map<?,?>)((Map<?,?>)cases.get(1)).get("request");Map<String,Object> p=json.readValue(json.writeValueAsString(source),Map.class);p.put("attemptId",UUID.randomUUID().toString());p.put("contextId",f.context);p.put("deviceId",f.device);return p;}}
    private Map<String,Object> settings(int options,boolean sound,boolean celebration,String reward){return Map.of("optionCount",options,"soundEnabled",sound,"celebrationEnabled",celebration,"rewardKind",reward);}
    private Map<String,Object> expectedSettings(int options,boolean sound,boolean celebration,String reward,String language){return Map.of("optionCount",options,"soundEnabled",sound,"celebrationEnabled",celebration,"rewardKind",reward,"language",language);}
    private String draft(String alias){return json.writeValueAsString(Map.of("alias",alias,"avatarKey","AVATAR_1","settings",settings(3,false,false,"STAR")));}
    private String plan(String activity){return json.writeValueAsString(Map.of("entries",List.of(Map.of("activityId",activity,"activityVersion",1))));}
    private String create(State a,String alias) throws Exception {var response=a.send("POST","/students",draft(alias),null,true);assertEquals(201,response.statusCode());return (String)body(response).get("id");}
    private Map<?,?> body(HttpResponse<String> response){return json.readValue(response.body(),Map.class);}
    private void code(int status,String code,HttpResponse<String> response){assertEquals(status,response.statusCode(),response.body());assertEquals(code,body(response).get("code"));assertEquals("no-store",response.headers().firstValue("Cache-Control").orElseThrow());}
    private long scalar(String query) throws Exception {try(var c=database.getConnection();var s=c.createStatement();var r=s.executeQuery(query)){assertTrue(r.next());return r.getLong(1);}}
    private String text(String query) throws Exception {try(var c=database.getConnection();var s=c.createStatement();var r=s.executeQuery(query)){assertTrue(r.next());return r.getString(1);}}
    private void execute(String query) throws Exception {try(var c=database.getConnection();var s=c.createStatement()){s.execute(query);}}
    private String profileRow(String id) throws Exception{return text("SELECT jsonb_build_object('row',to_jsonb(p),'xmin',p.xmin::text)::text FROM student_profile p WHERE id='"+id+"'::uuid");}
    private String contextRow(String id) throws Exception{return text("SELECT to_jsonb(c)::text FROM learning_context c WHERE id='"+id+"'::uuid");}
    private String sessionRow(String hash) throws Exception{return text("SELECT md5(to_jsonb(s)::text) FROM browser_session s WHERE credential_hash='"+hash+"'");}
    private String revisionRow(String id) throws Exception{return text("SELECT jsonb_build_object('revision',to_jsonb(r),'entries',(SELECT jsonb_agg(to_jsonb(e) ORDER BY position) FROM plan_entry e WHERE e.plan_revision_id=r.id))::text FROM plan_revision r WHERE id='"+id+"'::uuid");}
    private void waitForStudentLocks() throws Exception {long until=System.nanoTime()+TimeUnit.SECONDS.toNanos(8),waiting=0;while(System.nanoTime()<until){waiting=scalar("SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE '%student_profile%'");if(waiting>=2)break;Thread.sleep(25);}assertTrue(waiting>=2,"Both real requests must reach the student row lock");}
    private State login(String username) throws Exception {var a=new State();a.csrf=(String)body(a.send("GET","/auth/csrf",null,null,false)).get("token");assertEquals(200,a.send("POST","/auth/login",json.writeValueAsString(Map.of("username",username,"password",password)),null,true).statusCode());a.csrf=(String)body(a.send("GET","/auth/csrf",null,null,false)).get("token");return a;}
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
