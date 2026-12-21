package edu.usm.ppdk.test.integration;

import edu.usm.ppdk.api.dto.TeacherSeedRequestDTO;
import edu.usm.ppdk.cases.identity.IIdentitySeedCase;
import edu.usm.ppdk.cases.curriculum.ICurriculumSeedCase;
import edu.usm.ppdk.domain.identity.adapter.port.ICredentialPort;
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
import static org.junit.jupiter.api.Assertions.*;

/** 完整操作矩阵使用真实PG/HTTPS；输出仅模式/操作/状态，不输出Cookie/CSRF/正文。 */
@EnabledIfEnvironmentVariable(named="SERVICE_DB_IT",matches="true")
@ActiveProfiles({"test","db"})
@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT,properties={
        "server.ssl.enabled=${PPDK_HTTPS_IT:false}","server.ssl.key-store=${PPDK_TEST_KEYSTORE:}",
        "server.ssl.key-store-password=${PPDK_TEST_KEYSTORE_PASSWORD:}","server.ssl.key-store-type=PKCS12"})
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class SecurityMatrixHttpTest {
    @LocalServerPort int port;
    @Autowired IIdentitySeedCase identities;
    @Autowired ICurriculumSeedCase content;
    @Autowired ICredentialPort credentials;
    @Autowired DataSource database;
    final JsonMapper json=JsonMapper.builder().build();
    final UUID teacherA=UUID.randomUUID(),teacherB=UUID.randomUUID();
    final String usernameA="security-"+teacherA,usernameB="security-"+teacherB,password="test-only-"+UUID.randomUUID();
    final List<Map<String,Object>> matrix=new ArrayList<>();HttpClient client;String base;boolean tls;
    @BeforeAll void setup() throws Exception {
        identities.seedTeachers(List.of(new TeacherSeedRequestDTO(teacherA,usernameA,password),new TeacherSeedRequestDTO(teacherB,usernameB,password)));
        try(var in=getClass().getClassLoader().getResourceAsStream("seed/activities.json")){
            assertEquals(6,content.seedContent(((List<?>)json.readValue(in,Map.class).get("activities")).stream().map(json::writeValueAsString).toList(),false));
        }
        tls="true".equals(System.getenv("PPDK_HTTPS_IT"));var builder=HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5));
        if(tls){var trust=KeyStore.getInstance(KeyStore.getDefaultType());trust.load(null,null);
            try(var in=Files.newInputStream(Path.of(System.getenv("PPDK_TEST_CA")))){trust.setCertificateEntry("local-ca",CertificateFactory.getInstance("X.509").generateCertificate(in));}
            var factory=TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());factory.init(trust);var ssl=SSLContext.getInstance("TLS");ssl.init(null,factory.getTrustManagers(),null);builder.sslContext(ssl);}
        client=builder.build();base=(tls?"https":"http")+"://127.0.0.1:"+port+"/api/v1";
    }
    @AfterAll void finish() throws Exception {if(client!=null)client.close();Files.writeString(Path.of("target/b16-security-matrix.json"),json.writeValueAsString(Map.of("actualHttps",tls,"requests",matrix,"limits",List.of("Observed method/operation/status matrix only; transaction assertions are in actual test methods.","No cookies, passwords, CSRF or request/response bodies retained."))));}

    @Test void frameworkMethodNegotiationAndUnknownRouteKeepSafeHttpSemantics() throws Exception {
        var anonymous=new State();var unsupported=anonymous.send("GET","/auth/login",null,null,false,Map.of());problem(405,"METHOD_NOT_ALLOWED",unsupported);assertTrue(unsupported.headers().firstValue("Allow").orElseThrow().contains("POST"));record("ANONYMOUS","unsupportedLoginGet",405,unsupported);
        var head=anonymous.send("HEAD","/auth/login",null,null,false,Map.of());assertEquals(405,head.statusCode());assertEquals("",head.body());assertTrue(head.headers().firstValue("Allow").orElseThrow().contains("POST"));record("ANONYMOUS","unsupportedLoginHead",405,head);
        var options=anonymous.send("OPTIONS","/auth/login",null,null,false,Map.of());assertEquals(200,options.statusCode());assertEquals("",options.body());assertTrue(options.headers().firstValue("Allow").orElseThrow().contains("POST"));record("ANONYMOUS","loginOptions",200,options);
        var teacher=login(usernameA);problem(404,"RESOURCE_NOT_FOUND",teacher.send("GET","/not-a-route-"+UUID.randomUUID(),null,null,false,Map.of()));
        var readHead=teacher.send("HEAD","/students",null,null,false,Map.of());assertEquals(200,readHead.statusCode());assertEquals("",readHead.body());assertEquals("no-store",readHead.headers().firstValue("Cache-Control").orElseThrow());
    }

    @Test void unacceptableRepresentationRejectsAllTwentyTwoBodyOperationsBeforeCaseCommit() throws Exception {
        var f=activated();var teacher=login(usernameA);String before=history(f.student),session=session(teacher),learnerSession=session(f.learner);long students=countStudents();int checked=0;
        for(var op:operations(f))if(!op.id.equals("logout")){
            var actor=op.id.equals("createContextTeacherSession")?f.learner:teacher;
            var response=actor.send(op.method,op.path,op.body,op.etag,true,Map.of("Accept",List.of("text/plain")));
            problem(406,"NOT_ACCEPTABLE",response);record("UNACCEPTABLE",op.id,406,response);checked++;
        }
        assertEquals(24,checked);assertEquals(before,history(f.student));assertEquals(session,session(teacher));assertEquals(learnerSession,session(f.learner));assertEquals(students,countStudents());
        var noBodyLogout=teacher.send("POST","/auth/logout",null,null,true,Map.of("Accept",List.of("text/plain")));assertEquals(204,noBodyLogout.statusCode());assertEquals("",noBodyLogout.body());
    }

    @Test void anonymousMatrixCoversAllTwentyThreeOperationsWithoutLearningWrites() throws Exception {
        var f=activated();var anonymous=new State();anonymous.csrf=(String)body(anonymous.send("GET","/auth/csrf",null,null,false,Map.of())).get("token");String before=history(f.student);int checked=0;
        for(var op:operations(f)){
            var response=anonymous.send(op.method,op.path,op.body,op.etag,true,Map.of());
            int expected=Set.of("readCsrf","readSession").contains(op.id)?200:op.id.equals("registerTeacher")?403:401;
            if(expected==403)problem(403,"INVALID_REGISTRATION_SECRET",response);
            else if(expected==401)problem(401,op.id.equals("login")?"INVALID_CREDENTIALS":"AUTH_REQUIRED",response);
            else assertEquals(200,response.statusCode());
            record("ANONYMOUS",op.id,expected,response);checked++;
        }
        assertEquals(25,checked);assertEquals(before,history(f.student));
    }

    @Test void learnerDeniesEveryTeacherOnlyOperationAndGenericLoginAndPreservesFailedSession() throws Exception {
        var f=activated();String before=history(f.student),session=session(f.learner);int checked=0;
        for(var op:operations(f))if(teacherOnly().contains(op.id) || op.id.equals("login") || op.id.equals("registerTeacher")){
            var response=f.learner.send(op.method,op.path,op.body,op.etag,true,Map.of());problem(403,"ROLE_FORBIDDEN",response);record("LEARNER",op.id,403,response);checked++;
        }
        assertEquals(17,checked);assertEquals(before,history(f.student));assertEquals(session,session(f.learner));
        var teacher=login(usernameA);String teacherSession=session(teacher);
        var learnerOnly=operations(f).stream().filter(o->o.id.equals("createContextTeacherSession")).findFirst().orElseThrow();
        var teacherDenied=teacher.send(learnerOnly.method,learnerOnly.path,learnerOnly.body,learnerOnly.etag,true,Map.of());
        problem(403,"ROLE_FORBIDDEN",teacherDenied);record("TEACHER_DENIED",learnerOnly.id,403,teacherDenied);
        assertEquals(teacherSession,session(teacher));
        assertEquals(200,f.learner.send("GET","/learning-contexts/"+f.context,null,null,false,Map.of()).statusCode());
        assertEquals(200,f.learner.send("GET","/learning-contexts/"+f.context+"/bundle",null,null,false,Map.of()).statusCode());
    }

    @Test void everyObjectOperationHidesOtherTeacherObjectsWithoutTouchOrWrites() throws Exception {
        var f=activated();var other=login(usernameB);String before=history(f.student),session=session(other),learnerSession=session(f.learner);int checked=0;
        for(var op:operations(f))if(Set.of("readStudent","updateStudent","readPlan","replacePlan","readSummary","listAttempts","listStudentContexts","readAttempt","prepareContext","readContext","readBundle","activateContext","closeContext","receiveAttempt","resumeContext").contains(op.id)){
            var response=other.send(op.method,op.path,op.body,op.etag,true,Map.of());problem(404,"RESOURCE_NOT_FOUND",response);record("OTHER_TEACHER",op.id,404,response);checked++;
        }
        assertEquals(15,checked);
        var otherTeacherHelp=f.learner.send("POST","/learning-contexts/"+f.context+"/teacher-session",json.writeValueAsString(Map.of("username",usernameB,"password",password)),null,true,Map.of());
        problem(401,"INVALID_CREDENTIALS",otherTeacherHelp);record("OTHER_TEACHER_HELP","createContextTeacherSession",401,otherTeacherHelp);
        var unboundContextHelp=f.learner.send("POST","/learning-contexts/"+UUID.randomUUID()+"/teacher-session",json.writeValueAsString(Map.of("username",usernameA,"password",password)),null,true,Map.of());
        problem(404,"RESOURCE_NOT_FOUND",unboundContextHelp);record("UNBOUND_CONTEXT_HELP","createContextTeacherSession",404,unboundContextHelp);
        assertEquals(before,history(f.student));assertEquals(session,session(other));assertEquals(learnerSession,session(f.learner));
    }

    @Test void allElevenUnsafeOperationsEnforceCurrentCsrfAndOriginBeforeBusiness() throws Exception {
        var f=activated();var teacher=login(usernameA);String before=history(f.student),session=session(teacher),learnerSession=session(f.learner);long students=countStudents();int checked=0;
        for(var op:operations(f))if(!op.method.equals("GET")){
            var actor=op.id.equals("createContextTeacherSession")?f.learner:teacher;
            var csrf=actor.send(op.method,op.path,op.body,op.etag,false,Map.of());problem(403,"CSRF_INVALID",csrf);record("MISSING_CSRF",op.id,403,csrf);
            for(var origins:List.of(List.of("null"),List.of("https://untrusted.invalid"),List.of("https://localhost:8443","https://localhost:8443"))){
                var response=actor.send(op.method,op.path,op.body,op.etag,true,Map.of("Origin",origins));problem(403,"ORIGIN_FORBIDDEN",response);record("BAD_ORIGIN",op.id,403,response);
            }
            checked++;
        }
        assertEquals(12,checked);assertEquals(before,history(f.student));assertEquals(session,session(teacher));assertEquals(learnerSession,session(f.learner));assertEquals(students,countStudents());
    }

    @Test void safeProblemSecurityHeadersAndTransportLimitDoNotEchoCanary() throws Exception {
        var teacher=login(usernameA);String session=session(teacher),canary="private-canary-"+UUID.randomUUID();long students=countStudents();
        var duplicate=teacher.send("POST","/students","{\"alias\":\""+canary+"\",\"alias\":\"x\"}",null,true,Map.of());problem(400,"MALFORMED_REQUEST",duplicate);assertFalse(duplicate.body().contains(canary));
        var oversized=teacher.send("POST","/students","{\"alias\":\""+canary+"x".repeat(65536)+"\"}",null,true,Map.of());problem(413,"PAYLOAD_TOO_LARGE",oversized);assertFalse(oversized.body().contains(canary));
        assertEquals("nosniff",duplicate.headers().firstValue("X-Content-Type-Options").orElseThrow());assertEquals("DENY",duplicate.headers().firstValue("X-Frame-Options").orElseThrow());if(tls)assertTrue(duplicate.headers().firstValue("Strict-Transport-Security").orElseThrow().contains("max-age="));
        var forged=teacher.send("GET","/students?unknown="+canary,null,null,false,Map.of("X-Request-ID",List.of(canary)));problem(400,"MALFORMED_REQUEST",forged);assertFalse(forged.body().contains(canary));assertFalse(forged.headers().firstValue("X-Request-ID").orElseThrow().equals(canary));
        assertEquals(session,session(teacher));assertEquals(students,countStudents());
    }

    private record Op(String id,String method,String path,String body,String etag) { }
    private record Fixture(State learner,String student,String context,String device,String digest,String revision,String attempt,Map<String,Object> payload) { }
    private Set<String> teacherOnly(){return Set.of("listStudents","createStudent","readStudent","updateStudent","listActivities","readActivity","readPlan","replacePlan","readSummary","listAttempts","listStudentContexts","readAttempt","prepareContext","closeContext","resumeContext");}
    private List<Op> operations(Fixture f){
        String student="/students/"+f.student,context="/learning-contexts/"+f.context;
        return List.of(new Op("readCsrf","GET","/auth/csrf",null,null),new Op("readSession","GET","/auth/session",null,null),new Op("login","POST","/auth/login",json.writeValueAsString(Map.of("username",usernameA,"password",password+"-wrong")),null),new Op("registerTeacher","POST","/auth/register",json.writeValueAsString(Map.of("registrationKey","wrong-key-matrix","username","matrix-"+UUID.randomUUID(),"password","validpass123","displayName","Matrix Teacher")),null),new Op("logout","POST","/auth/logout",null,null),
                new Op("listStudents","GET","/students",null,null),new Op("createStudent","POST","/students",draft(),null),new Op("readStudent","GET",student,null,null),new Op("updateStudent","PATCH",student,"{\"alias\":\"Must not commit\"}","\"1\""),
                new Op("listActivities","GET","/activities",null,null),new Op("readActivity","GET","/activities/object-recognition/versions/1",null,null),new Op("readPlan","GET",student+"/plan",null,null),new Op("replacePlan","PUT",student+"/plan","{\"entries\":[{\"activityId\":\"object-recognition\",\"activityVersion\":1}]}","\"1\""),
                new Op("prepareContext","POST","/learning-contexts",json.writeValueAsString(Map.of("contextId",UUID.randomUUID().toString(),"studentId",f.student,"planRevisionId",f.revision,"expectedProfileVersion",1,"deviceId",UUID.randomUUID().toString())),null),new Op("readContext","GET",context,null,null),new Op("readBundle","GET",context+"/bundle",null,null),new Op("activateContext","POST",context+"/activate",json.writeValueAsString(Map.of("bundleDigest",f.digest)),null),new Op("closeContext","POST",context+"/close",null,null),
                new Op("receiveAttempt","PUT","/attempts/"+f.attempt,json.writeValueAsString(f.payload),null),new Op("readAttempt","GET","/attempts/"+f.attempt,null,null),new Op("readSummary","GET",student+"/summary",null,null),new Op("listAttempts","GET",student+"/attempts",null,null),new Op("listStudentContexts","GET",student+"/contexts",null,null),
                new Op("createContextTeacherSession","POST",context+"/teacher-session",json.writeValueAsString(Map.of("username",usernameA,"password",password+"-wrong")),null),
                new Op("resumeContext","POST",context+"/resume",null,null));
    }
    private Fixture activated() throws Exception {
        var a=login(usernameA);var created=a.send("POST","/students",draft(),null,true,Map.of());assertEquals(201,created.statusCode());String student=(String)body(created).get("id");
        var plan=a.send("PUT","/students/"+student+"/plan","{\"entries\":[{\"activityId\":\"object-recognition\",\"activityVersion\":1}]}","\"0\"",true,Map.of());assertEquals(200,plan.statusCode());String revision=(String)body(plan).get("revisionId"),context=UUID.randomUUID().toString(),device=UUID.randomUUID().toString();
        var prepare=a.send("POST","/learning-contexts",json.writeValueAsString(Map.of("contextId",context,"studentId",student,"planRevisionId",revision,"expectedProfileVersion",1,"deviceId",device)),null,true,Map.of());assertEquals(201,prepare.statusCode());String digest=(String)body(prepare).get("bundleDigest");
        assertEquals(200,a.send("POST","/learning-contexts/"+context+"/activate",json.writeValueAsString(Map.of("bundleDigest",digest)),null,true,Map.of()).statusCode());a.csrf=(String)body(a.send("GET","/auth/csrf",null,null,false,Map.of())).get("token");
        Map<String,Object> payload;try(var in=getClass().getClassLoader().getResourceAsStream("evidence-fixtures/golden-attempts.json")){var gold=(Map<?,?>)((List<?>)json.readValue(in,Map.class).get("cases")).get(1);payload=json.readValue(json.writeValueAsString(gold.get("request")),Map.class);}
        String attempt=UUID.randomUUID().toString();payload.put("attemptId",attempt);payload.put("contextId",context);payload.put("deviceId",device);assertEquals(201,a.send("PUT","/attempts/"+attempt,json.writeValueAsString(payload),null,true,Map.of()).statusCode());return new Fixture(a,student,context,device,digest,revision,attempt,payload);
    }
    private String draft(){return "{\"alias\":\"B16 Synthetic\",\"avatarKey\":\"AVATAR_1\",\"settings\":{\"optionCount\":3,\"soundEnabled\":false,\"celebrationEnabled\":false,\"rewardKind\":\"STAR\"}}";}
    private void problem(int status,String code,HttpResponse<String> response){assertEquals(status,response.statusCode());var p=body(response);assertEquals(status,p.get("status"));assertEquals(code,p.get("code"));assertEquals("application/problem+json",response.headers().firstValue("Content-Type").orElseThrow());assertEquals("no-store",response.headers().firstValue("Cache-Control").orElseThrow());assertEquals(p.get("requestId"),response.headers().firstValue("X-Request-ID").orElseThrow());UUID.fromString((String)p.get("requestId"));assertTrue(Set.of("type","title","status","code","detail","requestId","fieldErrors").containsAll(p.keySet()));assertFalse(response.body().contains("Exception"));assertFalse(response.body().contains(password));}
    private void record(String mode,String operation,int expected,HttpResponse<String> response){assertEquals(expected,response.statusCode());matrix.add(Map.of("mode",mode,"operation",operation,"expectedStatus",expected,"actualStatus",response.statusCode()));}
    private Map<?,?> body(HttpResponse<String> r){return json.readValue(r.body(),Map.class);}
    private State login(String username) throws Exception {var s=new State();s.csrf=(String)body(s.send("GET","/auth/csrf",null,null,false,Map.of())).get("token");assertEquals(200,s.send("POST","/auth/login",json.writeValueAsString(Map.of("username",username,"password",password)),null,true,Map.of()).statusCode());s.csrf=(String)body(s.send("GET","/auth/csrf",null,null,false,Map.of())).get("token");return s;}
    private String text(String query) throws Exception {try(var c=database.getConnection();var s=c.createStatement();var r=s.executeQuery(query)){assertTrue(r.next());return r.getString(1);}}
    private long countStudents() throws Exception {return Long.parseLong(text("SELECT count(*) FROM student_profile WHERE owner_teacher_id='"+teacherA+"'::uuid"));}
    private String session(State s) throws Exception {String hash=credentials.hash(s.cookie.substring(s.cookie.indexOf('=')+1));return text("SELECT md5(to_jsonb(s)::text) FROM browser_session s WHERE credential_hash='"+hash+"'");}
    private String history(String student) throws Exception {return text("SELECT md5(jsonb_build_object('profile',(SELECT to_jsonb(s) FROM student_profile s WHERE id='"+student+"'::uuid),'plans',(SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM learning_plan p WHERE student_id='"+student+"'::uuid),'revisions',(SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM plan_revision r JOIN learning_plan p ON p.id=r.plan_id WHERE p.student_id='"+student+"'::uuid),'entries',(SELECT jsonb_agg(to_jsonb(e) ORDER BY e.plan_revision_id,e.position) FROM plan_entry e JOIN plan_revision r ON r.id=e.plan_revision_id JOIN learning_plan p ON p.id=r.plan_id WHERE p.student_id='"+student+"'::uuid),'contexts',(SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM learning_context c WHERE student_id='"+student+"'::uuid),'attempts',(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM attempt a WHERE student_id='"+student+"'::uuid),'items',(SELECT jsonb_agg(to_jsonb(i) ORDER BY i.attempt_id,i.position) FROM item_result i JOIN attempt a ON a.id=i.attempt_id WHERE a.student_id='"+student+"'::uuid),'rewards',(SELECT jsonb_agg(to_jsonb(r) ORDER BY r.attempt_id) FROM reward_grant r JOIN attempt a ON a.id=r.attempt_id WHERE a.student_id='"+student+"'::uuid))::text)");}
    private class State {
        String cookie,csrf;
        HttpResponse<String> send(String method,String path,String payload,String etag,boolean proof,Map<String,List<String>> extra) throws Exception {
            var request=HttpRequest.newBuilder(URI.create(base+path)).timeout(Duration.ofSeconds(20));if(cookie!=null)request.header("Cookie",cookie);if(proof && csrf!=null)request.header("X-CSRF-TOKEN",csrf);if(etag!=null)request.header("If-Match",etag);if(payload!=null)request.header("Content-Type","application/json");extra.forEach((name,values)->values.forEach(v->request.header(name,v)));request.method(method,payload==null?HttpRequest.BodyPublishers.noBody():HttpRequest.BodyPublishers.ofString(payload));var response=client.send(request.build(),HttpResponse.BodyHandlers.ofString());response.headers().firstValue("Set-Cookie").ifPresent(v->cookie=v.split(";",2)[0]);return response;
        }
    }
}
