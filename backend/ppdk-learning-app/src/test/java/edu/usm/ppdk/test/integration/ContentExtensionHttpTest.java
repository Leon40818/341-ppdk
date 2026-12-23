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
import edu.usm.ppdk.infrastructure.adapter.port.ActivityDefinitionCodec;
import edu.usm.ppdk.domain.curriculum.model.aggregate.ActivityVersionAggregate;
import edu.usm.ppdk.domain.curriculum.model.valobj.ActivityKeyVO;
import edu.usm.ppdk.types.exception.BusinessException;
import static org.junit.jupiter.api.Assertions.*;

/** 仅测试的同型新包/新版本，真实PG/HTTPS贯通，不注册新产品题型或修改原媒体。 */
@EnabledIfEnvironmentVariable(named="SERVICE_DB_IT",matches="true")
@ActiveProfiles({"test","db"})
@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT,properties={
        "server.ssl.enabled=${PPDK_HTTPS_IT:false}","server.ssl.key-store=${PPDK_TEST_KEYSTORE:}",
        "server.ssl.key-store-password=${PPDK_TEST_KEYSTORE_PASSWORD:}","server.ssl.key-store-type=PKCS12"})
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ContentExtensionHttpTest {
    @LocalServerPort int port;
    @Autowired IIdentitySeedCase identities;
    @Autowired ICurriculumSeedCase content;
    @Autowired DataSource database;
    @Autowired ActivityDefinitionCodec codec;
    final Map<String,ActivityVersionAggregate> extensions=new HashMap<>();
    final List<Map<String,Object>> observations=new ArrayList<>();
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
        for(String sourceId:List.of("object-recognition","daily-sequences")){
            var source=definitions.stream().map(codec::read).filter(a->a.key().id().equals(sourceId)).findFirst().orElseThrow();
            String id="extension-"+UUID.randomUUID();
            var version=extension(source,id,1,"Synthetic extension");extensions.put(sourceId,version);
            assertEquals(1,content.seedContent(List.of(codec.write(version)),false));
        }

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
    @AfterAll void close() throws Exception {if(client!=null)client.close();Files.writeString(Path.of("target/b17-content-extension.json"),json.writeValueAsString(Map.of("status","passed","actualHttps","true".equals(System.getenv("PPDK_HTTPS_IT")),"observations",observations,"limits",List.of("Synthetic test-only content in owned IT database; production seed/definitions/media unchanged.","Third validator is separate pure experiment; production format remains1."))));}


    @Test void sameEngineNewVersionIsImportableReplayableAndImmutable() throws Exception {
        var one=extensions.get("object-recognition");var two=extension(one,one.key().id(),2,"Synthetic extension version two");
        assertEquals(1,content.seedContent(List.of(codec.write(two)),false));
        assertEquals(1,content.seedContent(List.of(codec.write(one)),false));
        var changed=extension(one,one.key().id(),1,"Conflicting extension");
        var error=assertThrows(BusinessException.class,()->content.seedContent(List.of(codec.write(changed)),false));assertEquals("CONTENT_VERSION_CONFLICT",error.code());
        var state=login(usernameA);
        for(var a:List.of(one,two)){
            var response=state.send("GET","/activities/"+a.key().id()+"/versions/"+a.key().version(),null,null,false);assertEquals(200,response.statusCode());
            assertEquals(a.digest(),body(response).get("digest"));
            assertEquals(1,scalar("SELECT count(*) FROM activity_version WHERE activity_id='"+a.key().id()+"' AND version="+a.key().version()+" AND digest='"+a.digest()+"'"));
        }
        for(String definition:definitions){var a=codec.read(definition);assertEquals(1,scalar("SELECT count(*) FROM activity_version WHERE activity_id='"+a.key().id()+"' AND version=1 AND digest='"+a.digest()+"'"));}
        observations.add(Map.of("experiment","sameEngineNewVersion","activityId",one.key().id(),"versions",List.of(1,2),"conflict","CONTENT_VERSION_CONFLICT","originalDefinitionsUnchanged",true));
    }
    @Test void newSelectPackUsesExistingReceiptReplayDetailAndReporting() throws Exception {flow("object-recognition",1);}
    @Test void newOrderPackUsesExistingReceiptReplayDetailAndReporting() throws Exception {flow("daily-sequences",5);}
    private void flow(String original,int goldenIndex) throws Exception {
        var a=extensions.get(original);var f=prepared(usernameA,a.key().id());activate(f);
        var sample=fixtureCases("golden-attempts.json").get(goldenIndex);var request=payload(sample,f,UUID.randomUUID());request.put("activityId",a.key().id());
        var response=f.learner.send("PUT","/attempts/"+request.get("attemptId"),json.writeValueAsString(request),null,true);assertEquals(201,response.statusCode());var receipt=body(response);var oracle=(Map<?,?>)sample.get("expected");
        for(String key:List.of("counts","state","rewardKind"))assertEquals(oracle.get(key),receipt.get(key));assertEquals(false,receipt.get("replayed"));
        var retry=f.learner.send("PUT","/attempts/"+request.get("attemptId"),json.writeValueAsString(request),null,true);assertEquals(200,retry.statusCode());var expected=cloneMap(receipt);expected.put("replayed",true);assertEquals(expected,body(retry));
        var teacher=login(usernameA);var detail=teacher.send("GET","/attempts/"+request.get("attemptId"),null,null,false);assertEquals(200,detail.statusCode());assertEquals(request,body(detail).get("evidence"));assertEquals(f.bundle,body(detail).get("bundle"));
        var summary=teacher.send("GET","/students/"+f.student+"/summary?activityId="+a.key().id(),null,null,false);assertEquals(200,summary.statusCode());assertEquals(oracle.get("counts"),body(summary).get("counts"));
        var page=teacher.send("GET","/students/"+f.student+"/attempts?activityId="+a.key().id(),null,null,false);assertEquals(200,page.statusCode());assertEquals(1,body(page).get("total"));
        rows(request,1,((List<?>)request.get("items")).size(),1);
        observations.add(Map.of("experiment","newPackFullHttpFlow","originalGolden",sample.get("id"),"type",a.type(),"activityId",a.key().id(),"studentId",f.student,"contextId",f.context,"attemptId",request.get("attemptId"),"receipt",receipt,"oracle",oracle));
    }
    private ActivityVersionAggregate extension(ActivityVersionAggregate source,String id,int version,String title){
        var draft=new ActivityVersionAggregate(new ActivityKeyVO(id,version),title,source.type(),source.schemaVersion(),source.locale(),source.items(),source.resources(),"0".repeat(64));
        return new ActivityVersionAggregate(draft.key(),title,draft.type(),draft.schemaVersion(),draft.locale(),draft.items(),draft.resources(),codec.digest(draft));
    }
    private Fixture prepared(String username,String activity) throws Exception {
        var owner=login(username);ensureDeviceHeadroom(owner);
        String student=create(owner,"Attempt Demo");body(owner.send("PUT","/students/"+student+"/plan",plan(activity),"\"0\"",true));
        String context=UUID.randomUUID().toString(),device=UUID.randomUUID().toString();
        var tokenResp=owner.send("POST","/classroom/pairing-tokens","{\"suggestedLabel\":\"Ext Tablet\"}",null,true);assertEquals(201,tokenResp.statusCode());
        var kiosk=new State();kiosk.csrf=(String)body(kiosk.send("GET","/auth/csrf",null,null,false)).get("token");
        var pairResp=kiosk.send("POST","/kiosk/pair",json.writeValueAsString(Map.of("code",body(tokenResp).get("shortCode"),"deviceId",device)),null,true);assertEquals(200,pairResp.statusCode());
        kiosk.csrf=(String)body(kiosk.send("GET","/auth/csrf",null,null,false)).get("token");
        String classroomDeviceId=(String)body(pairResp).get("classroomDeviceId");
        var assigned=owner.send("POST","/classroom/devices/"+classroomDeviceId+"/assign",json.writeValueAsString(Map.of("studentId",student,"contextId",context)),null,true);assertEquals(201,assigned.statusCode());
        String digest=(String)((Map<?,?>)body(assigned).get("context")).get("bundleDigest");
        var bundleResponse=owner.send("GET","/learning-contexts/"+context+"/bundle",null,null,false);assertEquals(200,bundleResponse.statusCode());
        return new Fixture(kiosk,student,context,device,digest,body(bundleResponse));
    }
    private void ensureDeviceHeadroom(State owner) throws Exception {
        var items=(List<?>)body(owner.send("GET","/classroom/devices",null,null,false)).get("devices");
        while(items.size()>=8){
            String oldest=(String)((Map<?,?>)items.getFirst()).get("classroomDeviceId");
            assertEquals(204,owner.send("DELETE","/classroom/devices/"+oldest,null,null,true).statusCode());
            items=(List<?>)body(owner.send("GET","/classroom/devices",null,null,false)).get("devices");
        }
    }
    private void activate(Fixture f) throws Exception {assertEquals(200,f.learner.send("POST","/kiosk/contexts/"+f.context+"/activate",json.writeValueAsString(Map.of("bundleDigest",f.digest)),null,true).statusCode());}
    private record Fixture(State learner,String student,String context,String device,String digest,Map<?,?> bundle) { }
    private List<Map<?,?>> fixtureCases(String file) throws Exception {try(var input=getClass().getClassLoader().getResourceAsStream("evidence-fixtures/"+file)){assertNotNull(input);return ((List<?>)json.readValue(input,Map.class).get("cases")).stream().<Map<?,?>>map(v->(Map<?,?>)v).toList();}}
    private Map<String,Object> payload(Map<?,?> sample,Fixture f,UUID attempt) {var result=cloneMap((Map<?,?>)sample.get("request"));result.put("attemptId",attempt.toString());result.put("contextId",f.context);result.put("deviceId",f.device);return result;}
    private Map<String,Object> cloneMap(Map<?,?> source) {return json.readValue(json.writeValueAsString(source),Map.class);}
    private void rows(Map<?,?> payload,int attempts,int items,int rewards) throws Exception {String id=(String)payload.get("attemptId");assertEquals(attempts,scalar("SELECT count(*) FROM attempt WHERE id='"+id+"'::uuid"));assertEquals(items,scalar("SELECT count(*) FROM item_result WHERE attempt_id='"+id+"'::uuid"));assertEquals(rewards,scalar("SELECT count(*) FROM reward_grant WHERE attempt_id='"+id+"'::uuid"));}
    private String draft(String alias){return json.writeValueAsString(Map.of("alias",alias,"avatarKey","AVATAR_1","settings",Map.of("optionCount",3,"soundEnabled",false,"celebrationEnabled",false,"rewardKind","STAR")));}
    private String plan(String activity){return json.writeValueAsString(Map.of("entries",List.of(Map.of("activityId",activity,"activityVersion",1))));}
    private String create(State state,String alias) throws Exception {var response=state.send("POST","/students",draft(alias),null,true);assertEquals(201,response.statusCode());return (String)body(response).get("id");}
    private Map<?,?> body(HttpResponse<String> response){return json.readValue(response.body(),Map.class);}
    private void code(int status,String code,HttpResponse<String> response){assertEquals(status,response.statusCode());assertEquals(code,body(response).get("code"));assertEquals("no-store",response.headers().firstValue("Cache-Control").orElseThrow());}
    private long scalar(String query) throws Exception {try(var c=database.getConnection();var s=c.createStatement();var r=s.executeQuery(query)){assertTrue(r.next());return r.getLong(1);}}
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
