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
import static org.junit.jupiter.api.Assertions.*;

/** ORDER证据以真实PG/HTTPS执行，结果/奖励/原证据对照固定oracle及独立边界断言。 */
@EnabledIfEnvironmentVariable(named="SERVICE_DB_IT",matches="true")
@ActiveProfiles({"test","db"})
@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT,properties={
        "server.ssl.enabled=${PPDK_HTTPS_IT:false}","server.ssl.key-store=${PPDK_TEST_KEYSTORE:}",
        "server.ssl.key-store-password=${PPDK_TEST_KEYSTORE_PASSWORD:}","server.ssl.key-store-type=PKCS12"})
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class OrderAttemptHttpTest {
    @LocalServerPort int port;
    @Autowired IIdentitySeedCase identities;
    @Autowired ICurriculumSeedCase content;
    @Autowired DataSource database;
    final JsonMapper json=JsonMapper.builder().build();
    final UUID teacherA=UUID.randomUUID(),teacherB=UUID.randomUUID();
    final String usernameA="order-"+teacherA,usernameB="order-"+teacherB,password="test-only-"+UUID.randomUUID();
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


    @Test void bothRetainedOrderGoldenVectorsPersistEveryOracleFieldAndOriginalDetail() throws Exception {
        for(int index:List.of(5,6)) {
            var f=activated();var p=sample(f,index);var expected=expected(index);var receipt=f.state.send("PUT","/attempts/"+p.get("attemptId"),json.writeValueAsString(p),null,true);assertEquals(201,receipt.statusCode());assertReceipt(receipt,(String)expected.get("state"),(Map<?,?>)expected.get("counts"),expected.get("rewardKind"),false);rows(p,1,3,1);
            var owner=login(usernameA);var detail=owner.send("GET","/attempts/"+p.get("attemptId"),null,null,false);assertEquals(200,detail.statusCode());var d=body(detail);assertEquals(body(receipt),d.get("receipt"));assertEquals(p,d.get("evidence"));assertEquals(f.bundle,d.get("bundle"));assertEquals(expectedSettings(2,false,false,"STAR","en"),d.get("settings"));assertEquals("UNKNOWN",d.get("adultAssistance"));assertEquals(expected.get("itemOutcomes"),((List<?>)d.get("items")).stream().map(v->((Map<?,?>)v).get("outcome")).toList());
            var activity=(Map<?,?>)((List<?>)f.bundle.get("activities")).getFirst();var authored=(Map<?,?>)((List<?>)activity.get("items")).getFirst();assertEquals(3,((List<?>)authored.get("cards")).size());
            var other=login(usernameB);code(404,"RESOURCE_NOT_FOUND",other.send("GET","/attempts/"+p.get("attemptId"),null,null,false));code(404,"RESOURCE_NOT_FOUND",other.send("PUT","/attempts/"+p.get("attemptId"),json.writeValueAsString(p),null,true));
            String id=(String)p.get("attemptId");assertEquals(index==5?1:0,scalar("SELECT count(*) FROM item_result WHERE attempt_id='"+id+"'::uuid AND outcome='assisted_demo' AND demonstrated AND NOT first_submitted AND NOT first_correct_unassisted"));
        }
    }
    @Test void canonicalOrderReplayKeepsArraysAndFirstReceiptButChangedCardOrderConflicts() throws Exception {
        var f=activated();var p=sample(f,6);String path="/attempts/"+p.get("attemptId");var first=f.state.send("PUT",path,json.writeValueAsString(p),null,true);assertEquals(201,first.statusCode());
        var equivalent=cloneMap(p);for(String key:List.of("attemptId","contextId","deviceId"))equivalent.put(key,((String)equivalent.get(key)).toUpperCase(Locale.ROOT));equivalent.put("startedAt","2026-10-15T08:00:00.000000+08:00");equivalent.put("endedAt","2026-10-14T23:00:05.000-01:00");
        var retry=f.state.send("PUT",path,json.writeValueAsString(new TreeMap<>(equivalent)),null,true);assertEquals(200,retry.statusCode());assertEquals(body(first).get("receivedAt"),body(retry).get("receivedAt"));assertEquals(true,body(retry).get("replayed"));
        var changed=cloneMap(p);setEvents(changed,List.of(answer(1,List.of("c2","c1","c3"))));code(409,"ATTEMPT_CONFLICT",f.state.send("PUT",path,json.writeValueAsString(changed),null,true));rows(p,1,3,1);
    }
    @Test void fixedOrderAndExpandedIllegalEvidenceRejectWithoutAnyRowsAndOriginalIdRemainsUsable() throws Exception {
        var f=activated();for(var sample:cases("invalid-attempts.json"))if(((Map<?,?>)sample.get("request")).get("activityId").equals("daily-sequences")) {var p=cloneMap((Map<?,?>)sample.get("request"));bind(p,f);reject(f,p,(String)sample.get("expectedCode"));}
        var base=sample(f,6);String firstId=(String)base.get("attemptId");
        for(var events:List.of(List.of(event(1,"HINT_REVEALED")),List.of(event(1,"DEMO_REVEALED"),event(2,"DEMO_REVEALED")),List.of(answer(1,List.of("c1","c2","unknown"))),List.of(answer(1,List.of("c1","c2","c3")),event(2,"REPLAY")),List.of(event(1,"DEMO_REVEALED"),event(2,"DEMO_COMPLETED"),event(3,"REPLAY")),List.of(event(1,"SKIP"),event(2,"REPLAY")),List.of(event(2,"REPLAY")),List.of(Map.of("seq",1,"kind","ANSWER","answer",Map.of("type","SELECT_ONE","selectedChoiceId","c1"))))) {var p=cloneMap(base);p.put("attemptId",UUID.randomUUID().toString());setEvents(p,events);reject(f,p,"INVALID_EVIDENCE");}
        for(var cards:List.of(List.of("c1","c1","c3"),List.of("c1","c2"),List.of("c1","c2","c3","c4"))) {var p=cloneMap(base);p.put("attemptId",UUID.randomUUID().toString());setEvents(p,List.of(answer(1,cards)));reject(f,p,"VALIDATION_FAILED");}
        var unknown=cloneMap(base);setEvents(unknown,List.of(event(1,"SELECT_CARD")));reject(f,unknown,"VALIDATION_FAILED");var wrongVersion=cloneMap(base);wrongVersion.put("payloadVersion",2);reject(f,wrongVersion,"VALIDATION_FAILED");
        var extra=cloneMap(base);setEvents(extra,List.of(event(1,"DEMO_REVEALED"),Map.of("seq",2,"kind","DEMO_COMPLETED","answer",Map.of("type","ORDER_STEPS","orderedCardIds",List.of("c1","c2","c3")))));reject(f,extra,"VALIDATION_FAILED");
        base.put("attemptId",firstId);assertEquals(201,f.state.send("PUT","/attempts/"+firstId,json.writeValueAsString(base),null,true).statusCode());rows(base,1,3,1);
    }
    @Test void retryDemoStoppedAndDemoSkipKeepIndependentCountsAndRewardRules() throws Exception {
        var f=activated();var retry=sample(f,6);setEvents(retry,List.of(answer(1,List.of("c2","c1","c3")),answer(2,List.of("c1","c2","c3"))));accepted(f,retry,"completed",counts(3,3,2,3,0,0,0,0,0,0),"STAR",1);
        var stopped=sample(f,5);setEvents(stopped,List.of(event(1,"DEMO_REVEALED"),event(2,"REPLAY")));unopenedSuffix(stopped);stopped.put("activeMs",1000);stopped.put("endReason","STOPPED");accepted(f,stopped,"ended_early",counts(3,0,0,0,0,1,0,2,1,1),null,0);
        var skipped=sample(f,5);setEvents(skipped,List.of(event(1,"DEMO_REVEALED"),event(2,"REPLAY"),event(3,"SKIP")));accepted(f,skipped,"finished_with_skips",counts(3,2,2,2,0,1,1,0,0,1),null,0);
        var afterWrong=sample(f,6);setEvents(afterWrong,List.of(answer(1,List.of("c2","c1","c3")),event(2,"DEMO_REVEALED"),event(3,"REPLAY"),event(4,"DEMO_COMPLETED")));accepted(f,afterWrong,"completed",counts(3,3,2,3,0,1,0,0,0,1),"STAR",1);
        assertEquals(1,scalar("SELECT count(*) FROM item_result WHERE attempt_id='"+afterWrong.get("attemptId")+"'::uuid AND item_id='wash-hands' AND outcome='assisted_demo' AND first_submitted AND NOT first_correct_unassisted AND demonstrated"));
    }
    @Test void commonInvalidEndPrefixDurationAndLegalImmediateStopOrReverseClockApplyToOrder() throws Exception {
        var f=activated();var all=sample(f,6);all.put("endReason","STOPPED");reject(f,all,"INVALID_EVIDENCE");
        var unfinished=sample(f,6);setEvents(unfinished,List.of(answer(1,List.of("c2","c1","c3"))));unfinished.put("endReason","STOPPED");reject(f,unfinished,"INVALID_EVIDENCE");
        var time=sample(f,6);time.put("activeMs",3001);reject(f,time,"INVALID_EVIDENCE");
        var reverse=sample(f,6);reverse.put("startedAt","2026-10-15T00:01:00.000Z");accepted(f,reverse,"completed",counts(3,3,3,3,0,0,0,0,0,0),"STAR",1);
        var immediate=sample(f,6);for(var value:(List<?>)immediate.get("items")){var item=(Map<String,Object>)value;item.put("visited",false);item.put("activeMs",0);item.put("events",List.of());}immediate.put("activeMs",0);immediate.put("endReason","STOPPED");accepted(f,immediate,"ended_early",counts(3,0,0,0,0,0,0,3,0,0),null,0);
        var empty=cloneMap(immediate);empty.put("attemptId",UUID.randomUUID().toString());((Map<String,Object>)((List<?>)empty.get("items")).getFirst()).put("visited",true);accepted(f,empty,"ended_early",counts(3,0,0,0,0,0,0,2,1,0),null,0);
    }
    @Test void orderPreviewHasNoLearningWritesAndCurrentProfilePlanChangesDoNotRewriteHistoricalOrder() throws Exception {
        var owner=login(usernameA);var before=fingerprints();assertEquals(200,owner.send("GET","/activities/daily-sequences/versions/1",null,null,false).statusCode());assertEquals(before,fingerprints());
        var f=activated();assertEquals(200,owner.send("PATCH","/students/"+f.student,json.writeValueAsString(Map.of("settings",settings(3,true,true,"LEAF"))),"\"1\"",true).statusCode());assertEquals(200,owner.send("PUT","/students/"+f.student+"/plan",plan("object-recognition"),"\"1\"",true).statusCode());
        var p=sample(f,5);accepted(f,p,"completed",(Map<?,?>)expected(5).get("counts"),"STAR",1);assertEquals(204,owner.send("DELETE","/classroom/devices/"+f.classroomDevice,null,null,true).statusCode());code(401,"AUTH_REQUIRED",f.state.send("PUT","/attempts/"+p.get("attemptId"),json.writeValueAsString(p),null,true));
        assertEquals(200,owner.send("PUT","/attempts/"+p.get("attemptId"),json.writeValueAsString(p),null,true).statusCode());var next=sample(f,6);assertEquals(201,owner.send("PUT","/attempts/"+next.get("attemptId"),json.writeValueAsString(next),null,true).statusCode());rows(next,1,3,1);
        var d=body(owner.send("GET","/attempts/"+p.get("attemptId"),null,null,false));assertEquals(f.bundle,d.get("bundle"));assertEquals(expectedSettings(2,false,false,"STAR","en"),d.get("settings"));assertEquals(p,d.get("evidence"));
    }
    private Fixture activated() throws Exception {var f=prepared(usernameA);activate(f);return f;}
    private List<Map<?,?>> cases(String file) throws Exception {try(var input=getClass().getClassLoader().getResourceAsStream("evidence-fixtures/"+file)){assertNotNull(input);return ((List<?>)json.readValue(input,Map.class).get("cases")).stream().<Map<?,?>>map(v->(Map<?,?>)v).toList();}}
    private Map<?,?> expected(int index) throws Exception{return (Map<?,?>)cases("golden-attempts.json").get(index).get("expected");}
    private Map<String,Object> sample(Fixture f,int index) throws Exception {var p=cloneMap((Map<?,?>)cases("golden-attempts.json").get(index).get("request"));bind(p,f);return p;}
    private void bind(Map<String,Object> p,Fixture f){p.put("attemptId",UUID.randomUUID().toString());p.put("contextId",f.context);p.put("deviceId",f.device);}
    private Map<String,Object> cloneMap(Map<?,?> source){return json.readValue(json.writeValueAsString(source),Map.class);}
    private Map<String,Object> answer(int seq,List<String> cards){return Map.of("seq",seq,"kind","ANSWER","answer",Map.of("type","ORDER_STEPS","orderedCardIds",cards));}
    private Map<String,Object> event(int seq,String kind){return Map.of("seq",seq,"kind",kind);}
    private void setEvents(Map<String,Object> p,List<?> events){((Map<String,Object>)((List<?>)p.get("items")).getFirst()).put("events",events);}
    private void unopenedSuffix(Map<String,Object> p){var items=(List<?>)p.get("items");for(int i=1;i<items.size();i++){var item=(Map<String,Object>)items.get(i);item.put("visited",false);item.put("activeMs",0);item.put("events",List.of());}}
    private void reject(Fixture f,Map<String,Object> p,String code) throws Exception {var r=f.state.send("PUT","/attempts/"+p.get("attemptId"),json.writeValueAsString(p),null,true);code(422,code,r);assertFalse(((List<?>)body(r).get("fieldErrors")).isEmpty());rows(p,0,0,0);}
    private void accepted(Fixture f,Map<String,Object> p,String state,Map<?,?> counts,Object reward,int grants) throws Exception {var r=f.state.send("PUT","/attempts/"+p.get("attemptId"),json.writeValueAsString(p),null,true);assertEquals(201,r.statusCode(),r.body());assertReceipt(r,state,counts,reward,false);rows(p,1,3,grants);}
    private void assertReceipt(HttpResponse<String> r,String state,Map<?,?> counts,Object reward,boolean replayed){var d=body(r);assertEquals(state,d.get("state"));assertEquals(counts,d.get("counts"));assertEquals(reward,d.get("rewardKind"));assertEquals(replayed,d.get("replayed"));}
    private Map<String,Object> counts(int planned,int submitted,int correct,int resolved,int hinted,int demonstrated,int skipped,int unopened,int unfinished,int replay){return Map.of("plannedItems",planned,"firstSubmitted",submitted,"firstCorrectUnassisted",correct,"resolvedItems",resolved,"hintedItems",hinted,"demonstratedItems",demonstrated,"skippedItems",skipped,"unattemptedItems",unopened,"unfinishedItems",unfinished,"replayCount",replay);}
    private void rows(Map<?,?> p,int attempts,int items,int rewards) throws Exception {String id=(String)p.get("attemptId");assertEquals(attempts,scalar("SELECT count(*) FROM attempt WHERE id='"+id+"'::uuid"));assertEquals(items,scalar("SELECT count(*) FROM item_result WHERE attempt_id='"+id+"'::uuid"));assertEquals(rewards,scalar("SELECT count(*) FROM reward_grant WHERE attempt_id='"+id+"'::uuid"));}
    private Map<String,String> fingerprints() throws Exception {var result=new TreeMap<String,String>();for(String table:List.of("learning_context","attempt","item_result","reward_grant"))result.put(table,text("SELECT md5(COALESCE(string_agg(to_jsonb(t)::text,'' ORDER BY to_jsonb(t)::text),'')) FROM "+table+" t"));return result;}
    private Fixture prepared(String username) throws Exception {
        var a=login(username);ensureDeviceHeadroom(a);
        String student=create(a,"Context Demo");body(a.send("PUT","/students/"+student+"/plan",plan("daily-sequences"),"\"0\"",true));
        String context=UUID.randomUUID().toString(),device=UUID.randomUUID().toString();
        var tokenResp=a.send("POST","/classroom/pairing-tokens","{\"suggestedLabel\":\"Order Tablet\"}",null,true);assertEquals(201,tokenResp.statusCode());
        var kiosk=new State();kiosk.csrf=(String)body(kiosk.send("GET","/auth/csrf",null,null,false)).get("token");
        var pairResp=kiosk.send("POST","/kiosk/pair",json.writeValueAsString(Map.of("code",body(tokenResp).get("shortCode"),"deviceId",device)),null,true);assertEquals(200,pairResp.statusCode());
        kiosk.csrf=(String)body(kiosk.send("GET","/auth/csrf",null,null,false)).get("token");
        String classroomDevice=(String)body(pairResp).get("classroomDeviceId");
        var assigned=a.send("POST","/classroom/devices/"+classroomDevice+"/assign",json.writeValueAsString(Map.of("studentId",student,"contextId",context)),null,true);assertEquals(201,assigned.statusCode());
        String digest=(String)((Map<?,?>)body(assigned).get("context")).get("bundleDigest");
        var bundle=body(a.send("GET","/learning-contexts/"+context+"/bundle",null,null,false));
        return new Fixture(kiosk,student,context,device,classroomDevice,digest,bundle);
    }
    private void ensureDeviceHeadroom(State owner) throws Exception {
        var items=(List<?>)body(owner.send("GET","/classroom/devices",null,null,false)).get("devices");
        while(items.size()>=8){
            String oldest=(String)((Map<?,?>)items.getFirst()).get("classroomDeviceId");
            assertEquals(204,owner.send("DELETE","/classroom/devices/"+oldest,null,null,true).statusCode());
            items=(List<?>)body(owner.send("GET","/classroom/devices",null,null,false)).get("devices");
        }
    }
    private record Fixture(State state,String student,String context,String device,String classroomDevice,String digest,Map<?,?> bundle) { }
    private void activate(Fixture f) throws Exception {assertEquals(200,f.state.send("POST","/kiosk/contexts/"+f.context+"/activate",activation(f),null,true).statusCode());}
    private String activation(Fixture f){return json.writeValueAsString(Map.of("bundleDigest",f.digest));}
    private Map<String,Object> settings(int options,boolean sound,boolean celebration,String reward){return Map.of("optionCount",options,"soundEnabled",sound,"celebrationEnabled",celebration,"rewardKind",reward);}
    private Map<String,Object> expectedSettings(int options,boolean sound,boolean celebration,String reward,String language){return Map.of("optionCount",options,"soundEnabled",sound,"celebrationEnabled",celebration,"rewardKind",reward,"language",language);}
    private String draft(String alias){return json.writeValueAsString(Map.of("alias",alias,"avatarKey","AVATAR_1","settings",settings(2,false,false,"STAR")));}
    private String plan(String activity){return json.writeValueAsString(Map.of("entries",List.of(Map.of("activityId",activity,"activityVersion",1))));}
    private String create(State a,String alias) throws Exception {var response=a.send("POST","/students",draft(alias),null,true);assertEquals(201,response.statusCode());return (String)body(response).get("id");}
    private Map<?,?> body(HttpResponse<String> response){return json.readValue(response.body(),Map.class);}
    private void code(int status,String code,HttpResponse<String> response){assertEquals(status,response.statusCode(),response.body());assertEquals(code,body(response).get("code"));assertEquals("no-store",response.headers().firstValue("Cache-Control").orElseThrow());}
    private long scalar(String query) throws Exception {try(var c=database.getConnection();var s=c.createStatement();var r=s.executeQuery(query)){assertTrue(r.next());return r.getLong(1);}}
    private String text(String query) throws Exception {try(var c=database.getConnection();var s=c.createStatement();var r=s.executeQuery(query)){assertTrue(r.next());return r.getString(1);}}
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
