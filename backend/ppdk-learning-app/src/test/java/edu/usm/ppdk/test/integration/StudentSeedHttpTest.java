package edu.usm.ppdk.test.integration;

import edu.usm.ppdk.api.dto.*;
import edu.usm.ppdk.cases.identity.IIdentitySeedCase;
import edu.usm.ppdk.cases.identity.IStudentSeedCase;
import edu.usm.ppdk.cases.curriculum.ICurriculumSeedCase;
import edu.usm.ppdk.types.exception.BusinessException;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.ActiveProfiles;
import tools.jackson.databind.json.JsonMapper;
import javax.net.ssl.*;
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

/** 原20合成定义映射到每测试独立教师/UUID；全部持久化和HTTP走真实PG与HTTPS。 */
@EnabledIfEnvironmentVariable(named="SERVICE_DB_IT",matches="true")
@ActiveProfiles({"test","db"})
@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT,properties={
        "server.ssl.enabled=${PPDK_HTTPS_IT:false}","server.ssl.key-store=${PPDK_TEST_KEYSTORE:}",
        "server.ssl.key-store-password=${PPDK_TEST_KEYSTORE_PASSWORD:}","server.ssl.key-store-type=PKCS12"})
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class StudentSeedHttpTest {
    @LocalServerPort int port;
    @Autowired IIdentitySeedCase identities;
    @Autowired IStudentSeedCase seeds;
    @Autowired ICurriculumSeedCase content;
    @Autowired DataSource database;
    final JsonMapper json=JsonMapper.builder().build();
    UUID teacherA,teacherB;String usernameA,usernameB;
    final String password="test-only-"+UUID.randomUUID();
    HttpClient client;String base;List<StudentSeedRequestDTO> templates;List<String> definitions;

    @BeforeAll void setup() throws Exception {
        try(var input=getClass().getClassLoader().getResourceAsStream("seed/identity.json")){
            var source=json.readValue(input,Map.class);assertEquals(2,((List<?>)source.get("teachers")).size());
            templates=((List<?>)source.get("students")).stream().map(v -> json.convertValue(v,StudentSeedRequestDTO.class)).toList();
        }
        assertEquals(20,templates.size());assertEquals(20,templates.stream().map(StudentSeedRequestDTO::id).distinct().count());assertEquals(2,templates.stream().filter(StudentSeedRequestDTO::archived).count());
        try(var input=getClass().getClassLoader().getResourceAsStream("seed/activities.json")){
            definitions=((List<?>)json.readValue(input,Map.class).get("activities")).stream().map(json::writeValueAsString).toList();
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
    @BeforeEach void teachers(){
        teacherA=UUID.randomUUID();teacherB=UUID.randomUUID();usernameA="seed-"+teacherA;usernameB="seed-"+teacherB;
        identities.seedTeachers(List.of(new TeacherSeedRequestDTO(teacherA,usernameA,password),new TeacherSeedRequestDTO(teacherB,usernameB,password)));
    }
    @AfterAll void close(){if(client!=null)client.close();}

    @Test void exactTwentyDefinitionsDryRunReseedAndOwnedHttpViews() throws Exception {
        var batch=batch();String before=fingerprint(batch);assertEquals(20,seeds.seedStudents(batch,true));assertEquals(before,fingerprint(batch));assertEquals(0,count(batch));
        assertEquals(20,seeds.seedStudents(batch,false));assertEquals(20,count(batch));var persisted=fingerprint(batch);
        assertEquals(20,seeds.seedStudents(batch,false));assertEquals(20,seeds.seedStudents(batch,true));assertEquals(persisted,fingerprint(batch));
        var a=login(usernameA);var b=login(usernameB);
        for(var s:batch){
            var own=s.ownerTeacherId().equals(teacherA)?a:b;var other=own==a?b:a;
            var response=own.send("GET","/students/"+s.id(),null,null,false);assertEquals(200,response.statusCode());var body=body(response);
            assertEquals(s.alias(),body.get("alias"));assertEquals(s.avatarKey(),body.get("avatarKey"));assertEquals(s.ownerTeacherId().toString(),body.get("ownerTeacherId"));
            assertEquals(s.archived(),body.get("archived"));assertEquals(1,body.get("version"));assertEquals(json.convertValue(s.settings(),Map.class),body.get("settings"));
            assertEquals(404,other.send("GET","/students/"+s.id(),null,null,false).statusCode());
        }
        for(var owner:List.of(a,b)){
            var all=body(owner.send("GET","/students?includeArchived=true&pageSize=50",null,null,false));assertEquals(10,all.get("total"));assertEquals(10,((List<?>)all.get("items")).size());
            var active=body(owner.send("GET","/students?pageSize=50",null,null,false));assertEquals(9,active.get("total"));assertEquals(9,((List<?>)active.get("items")).size());
        }
        var report=body(a.send("GET","/students/"+batch.getFirst().id()+"/summary",null,null,false));assertEquals(0,report.get("completedCount"));assertNull(report.get("firstCorrectRate"));
        assertEquals(401,new State().send("GET","/students/"+batch.getFirst().id(),null,null,false).statusCode());
    }

    @Test void lateDefinitionConflictRollsBackEarlierInsertAndNeverOverwrites() throws Exception {
        var initial=batch();seeds.seedStudents(initial,false);var existing=initial.getFirst();
        var first=new StudentSeedRequestDTO(new UUID(Long.MIN_VALUE,Long.MIN_VALUE),teacherA,"Demo rollback","AVATAR_1",existing.settings(),false,1);
        // 占用极小UUID时改用新的低位，避免跨运行固定记录；本测试事务失败不会留下它。
        while(count(List.of(first))!=0)first=new StudentSeedRequestDTO(new UUID(Long.MIN_VALUE,java.util.concurrent.ThreadLocalRandom.current().nextLong()),teacherA,"Demo rollback","AVATAR_1",existing.settings(),false,1);
        var changed=replace(existing,teacherA,"Changed Demo",existing.avatarKey(),existing.settings(),existing.archived(),1);
        var mixed=List.of(first,changed);String before=fingerprint(initial);
        assertEquals("SEED_CONFLICT",assertThrows(BusinessException.class,()->seeds.seedStudents(mixed,false)).code());
        assertEquals(0,count(List.of(first)));assertEquals(before,fingerprint(initial));
        assertEquals("SEED_CONFLICT",assertThrows(BusinessException.class,()->seeds.seedStudents(mixed,true)).code());assertEquals(0,count(List.of(first)));
    }

    @Test void allDefinitionFieldsAndEditedVersionConflictWithoutWrites() throws Exception {
        var batch=batch();seeds.seedStudents(batch,false);var s=batch.getFirst();var changedSettings=new SupportSettingsDTO(2,true,true,"LEAF");
        var variants=List.of(replace(s,teacherB,s.alias(),s.avatarKey(),s.settings(),s.archived(),1),replace(s,teacherA,s.alias(),"AVATAR_2",s.settings(),s.archived(),1),replace(s,teacherA,s.alias(),s.avatarKey(),changedSettings,s.archived(),1),replace(s,teacherA,s.alias(),s.avatarKey(),s.settings(),!s.archived(),1));
        String before=fingerprint(batch);
        for(var v:variants)assertEquals("SEED_CONFLICT",assertThrows(BusinessException.class,()->seeds.seedStudents(List.of(v),false)).code());
        assertEquals(before,fingerprint(batch));var a=login(usernameA);
        assertEquals(200,a.send("PATCH","/students/"+s.id(),"{\"alias\":\"Edited by teacher\"}","\"1\"",true).statusCode());
        var edited=fingerprint(batch);assertEquals("SEED_CONFLICT",assertThrows(BusinessException.class,()->seeds.seedStudents(batch,false)).code());assertEquals(edited,fingerprint(batch));
        assertEquals("Edited by teacher",body(a.send("GET","/students/"+s.id(),null,null,false)).get("alias"));
    }

    @Test void invalidBatchDuplicateAndAbsentOwnerDoNotPartiallyInsert() throws Exception {
        var batch=batch();var valid=batch.getFirst();var invalid=replace(batch.get(1),teacherA," ","AVATAR_1",valid.settings(),false,1);
        assertEquals("VALIDATION_FAILED",assertThrows(BusinessException.class,()->seeds.seedStudents(List.of(valid,invalid),false)).code());assertEquals(0,count(batch));
        assertEquals("VALIDATION_FAILED",assertThrows(BusinessException.class,()->seeds.seedStudents(List.of(valid,valid),false)).code());assertEquals(0,count(batch));
        assertEquals("VALIDATION_FAILED",assertThrows(BusinessException.class,()->seeds.seedStudents(List.of(replace(valid,teacherA,valid.alias(),valid.avatarKey(),valid.settings(),false,2)),false)).code());
        var absent=replace(batch.get(1),UUID.randomUUID(),"Demo missing owner","AVATAR_1",valid.settings(),false,1);
        for(boolean dry:List.of(true,false))assertEquals("SEED_CONFLICT",assertThrows(BusinessException.class,()->seeds.seedStudents(List.of(valid,absent),dry)).code());
        assertEquals(0,count(batch));
    }

    @Test void concurrentIdenticalBatchesConvergeOnExactlyTwentyRows() throws Exception {
        var batch=batch();var reverse=new ArrayList<>(batch);Collections.reverse(reverse);var ready=new CountDownLatch(2);var start=new CountDownLatch(1);
        try(var workers=Executors.newFixedThreadPool(2)){
            var first=workers.submit(()->{ready.countDown();assertTrue(start.await(5,TimeUnit.SECONDS));return seeds.seedStudents(batch,false);});
            var second=workers.submit(()->{ready.countDown();assertTrue(start.await(5,TimeUnit.SECONDS));return seeds.seedStudents(reverse,false);});
            assertTrue(ready.await(5,TimeUnit.SECONDS));start.countDown();assertEquals(20,first.get(15,TimeUnit.SECONDS));assertEquals(20,second.get(15,TimeUnit.SECONDS));
        }
        assertEquals(20,count(batch));var before=fingerprint(batch);assertEquals(20,seeds.seedStudents(batch,false));assertEquals(before,fingerprint(batch));
    }

    @Test void reseedPreservesActualPlanFrozenContextAttemptRewardAndContentVersions() throws Exception {
        var batch=batch();seeds.seedStudents(batch,false);String student=batch.getFirst().id().toString();var a=login(usernameA);
        var saved=a.send("PUT","/students/"+student+"/plan","{\"entries\":[{\"activityId\":\"object-recognition\",\"activityVersion\":1}]}","\"0\"",true);assertEquals(200,saved.statusCode());
        String context=UUID.randomUUID().toString(),device=UUID.randomUUID().toString();
        var tokenResp=a.send("POST","/classroom/pairing-tokens","{\"suggestedLabel\":\"Seed Tablet\"}",null,true);assertEquals(201,tokenResp.statusCode());
        var kiosk=new State();kiosk.csrf=(String)body(kiosk.send("GET","/auth/csrf",null,null,false)).get("token");
        var pairResp=kiosk.send("POST","/kiosk/pair",json.writeValueAsString(Map.of("code",body(tokenResp).get("shortCode"),"deviceId",device)),null,true);assertEquals(200,pairResp.statusCode());
        kiosk.csrf=(String)body(kiosk.send("GET","/auth/csrf",null,null,false)).get("token");
        String classroomDeviceId=(String)body(pairResp).get("classroomDeviceId");
        var assigned=a.send("POST","/classroom/devices/"+classroomDeviceId+"/assign",json.writeValueAsString(Map.of("studentId",student,"contextId",context)),null,true);assertEquals(201,assigned.statusCode());
        String digest=(String)((Map<?,?>)body(assigned).get("context")).get("bundleDigest");var bundle=a.send("GET","/learning-contexts/"+context+"/bundle",null,null,false);assertEquals(200,bundle.statusCode());String frozen=bundle.body();
        assertEquals(200,kiosk.send("POST","/kiosk/contexts/"+context+"/activate",json.writeValueAsString(Map.of("bundleDigest",digest)),null,true).statusCode());
        Map<String,Object> attempt;
        try(var input=getClass().getClassLoader().getResourceAsStream("evidence-fixtures/golden-attempts.json")){
            var gold=(Map<?,?>)((List<?>)json.readValue(input,Map.class).get("cases")).get(1);attempt=json.readValue(json.writeValueAsString(gold.get("request")),Map.class);
        }
        String id=UUID.randomUUID().toString();attempt.put("attemptId",id);attempt.put("contextId",context);attempt.put("deviceId",device);
        assertEquals(201,kiosk.send("PUT","/attempts/"+id,json.writeValueAsString(attempt),null,true).statusCode());
        var teacher=login(usernameA);var detail=teacher.send("GET","/attempts/"+id,null,null,false);assertEquals(200,detail.statusCode());
        String history=history(student),profiles=fingerprint(batch),versions=text("SELECT md5(jsonb_agg(to_jsonb(a) ORDER BY activity_id,version)::text) FROM activity_version a");
        assertEquals(20,seeds.seedStudents(batch,false));assertEquals(6,content.seedContent(definitions,false));
        assertEquals(profiles,fingerprint(batch));assertEquals(history,history(student));assertEquals(versions,text("SELECT md5(jsonb_agg(to_jsonb(a) ORDER BY activity_id,version)::text) FROM activity_version a"));
        assertEquals(detail.body(),teacher.send("GET","/attempts/"+id,null,null,false).body());assertEquals(frozen,kiosk.send("GET","/learning-contexts/"+context+"/bundle",null,null,false).body());
        assertEquals(1,Integer.parseInt(text("SELECT count(*) FROM reward_grant WHERE attempt_id='"+id+"'::uuid")));
    }

    private List<StudentSeedRequestDTO> batch(){
        var output=new ArrayList<StudentSeedRequestDTO>();for(int i=0;i<templates.size();i++){var s=templates.get(i);output.add(new StudentSeedRequestDTO(UUID.randomUUID(),i<10?teacherA:teacherB,s.alias(),s.avatarKey(),s.settings(),s.archived(),s.version()));}return output;
    }
    private StudentSeedRequestDTO replace(StudentSeedRequestDTO s,UUID owner,String alias,String avatar,SupportSettingsDTO settings,boolean archived,long version){return new StudentSeedRequestDTO(s.id(),owner,alias,avatar,settings,archived,version);}
    private String ids(List<StudentSeedRequestDTO> batch){return batch.stream().map(s->"'"+s.id()+"'::uuid").collect(java.util.stream.Collectors.joining(","));}
    private int count(List<StudentSeedRequestDTO> batch) throws Exception{return Integer.parseInt(text("SELECT count(*) FROM student_profile WHERE id IN ("+ids(batch)+")"));}
    private String fingerprint(List<StudentSeedRequestDTO> batch) throws Exception{return text("SELECT md5(coalesce(jsonb_agg(to_jsonb(s)||jsonb_build_object('xmin',s.xmin::text) ORDER BY id)::text,'[]')) FROM student_profile s WHERE id IN ("+ids(batch)+")");}
    private String history(String student) throws Exception {return text("SELECT md5(jsonb_build_object('plans',(SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM learning_plan p WHERE student_id='"+student+"'::uuid),'revisions',(SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM plan_revision r JOIN learning_plan p ON p.id=r.plan_id WHERE p.student_id='"+student+"'::uuid),'entries',(SELECT jsonb_agg(to_jsonb(e) ORDER BY e.plan_revision_id,e.position) FROM plan_entry e JOIN plan_revision r ON r.id=e.plan_revision_id JOIN learning_plan p ON p.id=r.plan_id WHERE p.student_id='"+student+"'::uuid),'contexts',(SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM learning_context c WHERE student_id='"+student+"'::uuid),'attempts',(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM attempt a WHERE student_id='"+student+"'::uuid),'items',(SELECT jsonb_agg(to_jsonb(i) ORDER BY i.attempt_id,i.position) FROM item_result i JOIN attempt a ON a.id=i.attempt_id WHERE a.student_id='"+student+"'::uuid),'rewards',(SELECT jsonb_agg(to_jsonb(r) ORDER BY r.attempt_id) FROM reward_grant r JOIN attempt a ON a.id=r.attempt_id WHERE a.student_id='"+student+"'::uuid))::text)");}
    private String text(String sql) throws Exception {try(var c=database.getConnection();var s=c.createStatement();var r=s.executeQuery(sql)){assertTrue(r.next());return r.getString(1);}}
    private Map<?,?> body(HttpResponse<String> r){return json.readValue(r.body(),Map.class);}
    private State login(String username) throws Exception {var s=new State();s.csrf=(String)body(s.send("GET","/auth/csrf",null,null,false)).get("token");assertEquals(200,s.send("POST","/auth/login",json.writeValueAsString(Map.of("username",username,"password",password)),null,true).statusCode());s.csrf=(String)body(s.send("GET","/auth/csrf",null,null,false)).get("token");return s;}
    private class State {
        String cookie,csrf;
        HttpResponse<String> send(String method,String path,String payload,String etag,boolean proof) throws Exception {
            var request=HttpRequest.newBuilder(URI.create(base+path)).timeout(Duration.ofSeconds(20));if(cookie!=null)request.header("Cookie",cookie);if(proof && csrf!=null)request.header("X-CSRF-TOKEN",csrf);if(etag!=null)request.header("If-Match",etag);if(payload!=null)request.header("Content-Type","application/json");request.method(method,payload==null?HttpRequest.BodyPublishers.noBody():HttpRequest.BodyPublishers.ofString(payload));
            var response=client.send(request.build(),HttpResponse.BodyHandlers.ofString());response.headers().firstValue("Set-Cookie").ifPresent(v->cookie=v.split(";",2)[0]);return response;
        }
    }
}
