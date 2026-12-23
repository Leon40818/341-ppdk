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
import java.time.Instant;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;

/** 报告以真实PG/HTTPS核算原oracle，Executor探针不替代SQL或事务。 */
@EnabledIfEnvironmentVariable(named="SERVICE_DB_IT",matches="true")
@ActiveProfiles({"test","db"})
@SpringBootTest(webEnvironment=SpringBootTest.WebEnvironment.RANDOM_PORT,properties={
        "server.ssl.enabled=${PPDK_HTTPS_IT:false}","server.ssl.key-store=${PPDK_TEST_KEYSTORE:}",
        "server.ssl.key-store-password=${PPDK_TEST_KEYSTORE_PASSWORD:}","server.ssl.key-store-type=PKCS12"})
@org.springframework.context.annotation.Import(ReportingHttpTest.ProbeConfiguration.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class ReportingHttpTest {
    @LocalServerPort int port;
    @Autowired IIdentitySeedCase identities;
    @Autowired ICurriculumSeedCase content;
    @Autowired DataSource database;
    @Autowired ReportProbe probe;
    @Autowired edu.usm.ppdk.infrastructure.dao.IProgressDao progress;
    @Autowired edu.usm.ppdk.domain.identity.adapter.port.ICredentialPort credentials;
    @org.springframework.test.context.bean.override.mockito.MockitoSpyBean edu.usm.ppdk.domain.learning.service.IEvidenceValidationService validation;
    final JsonMapper json=JsonMapper.builder().build();
    final UUID teacherA=UUID.randomUUID(),teacherB=UUID.randomUUID();
    final String usernameA="report-"+teacherA,usernameB="report-"+teacherB,password="test-only-"+UUID.randomUUID();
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



    @AfterEach void resetProbe(){probe.reset();org.mockito.Mockito.reset(validation);}
    @Test void emptyOwnedStudentHasNullRatesUnknownsAndEmptyPagesWithoutLearningWrites() throws Exception {
        var owner=login(usernameA);String student=create(owner,"Empty Report"),before=fingerprint(student);
        var response=owner.send("GET","/students/"+student+"/summary",null,null,false);assertEquals(200,response.statusCode());var result=body(response);summaryShape(result);assertEquals(zero(),result.get("counts"));
        for(String key:List.of("completionRate","firstCorrectRate","responseCoverage","resolutionRate","sessionCompletionRate","latestReceivedAt","from","to"))assertNull(result.get(key));
        for(String key:List.of("completedCount","finishedWithSkipsCount","endedEarlyCount","rewardCount","plannedActivityCount","completedActivityCount","unstartedActivityCount"))assertEquals(0,result.get(key));
        assertEquals(student,result.get("studentId"));assertNotNull(Instant.parse((String)result.get("generatedAt")));
        for(String query:List.of("","?page=3&pageSize=50","?page=2147483647&pageSize=50")){var page=page(owner,student,query);assertEquals(0,page.get("total"));assertEquals(List.of(),page.get("items"));}
        assertEquals(before,fingerprint(student));
    }
    @Test void sevenOriginalGoldensReconcileEveryDetailAndListToIntegerAggregateOracles() throws Exception {
        var f=activated();var expected=new HashMap<String,Map<?,?>>();var originals=new HashMap<String,Map<String,Object>>();
        for(int i=0;i<7;i++){var p=sample(i,f);var receipt=upload(f.learner,p);var oracle=(Map<?,?>)gold().get(i).get("expected");assertEquals(oracle.get("counts"),receipt.get("counts"));assertEquals(oracle.get("state"),receipt.get("state"));assertEquals(oracle.get("rewardKind"),receipt.get("rewardKind"));expected.put((String)p.get("attemptId"),oracle);originals.put((String)p.get("attemptId"),p);}
        var owner=login(usernameA);String before=fingerprint(f.student);var result=summary(owner,f.student,"");summaryShape(result);assertEquals(allCounts(),result.get("counts"));assertStates(result,3,1,3,3);ratio(result,"completionRate","0.428571");ratio(result,"firstCorrectRate","0.800000");ratio(result,"responseCoverage","0.483871");ratio(result,"resolutionRate","0.483871");
        var page=page(owner,f.student,"");assertEquals(7,page.get("total"));var items=(List<?>)page.get("items");assertEquals(7,items.size());var ids=items.stream().map(x->(String)((Map<?,?>)x).get("attemptId")).toList();assertEquals(expected.keySet().stream().sorted(Comparator.reverseOrder()).toList(),ids);
        Instant latest=null;
        for(Object value:items){var item=(Map<?,?>)value;String id=(String)item.get("attemptId");assertEquals(f.context,item.get("contextId"));assertEquals(expected.get(id).get("counts"),item.get("counts"));assertEquals(expected.get(id).get("state"),item.get("state"));assertEquals(Instant.parse((String)originals.get(id).get("endedAt")),Instant.parse((String)item.get("occurredAt")));var detailResponse=owner.send("GET","/attempts/"+id,null,null,false);assertEquals(200,detailResponse.statusCode());var detail=body(detailResponse);assertEquals(originals.get(id),detail.get("evidence"));assertEquals(f.bundle,detail.get("bundle"));assertEquals(item.get("counts"),((Map<?,?>)detail.get("receipt")).get("counts"));var received=Instant.parse((String)item.get("receivedAt"));if(latest==null || received.isAfter(latest))latest=received;}
        assertEquals(latest,Instant.parse((String)result.get("latestReceivedAt")));assertEquals(before,fingerprint(f.student));
    }
    @Test void activityFilterAndArchivedHistoryIgnoreCurrentPlanAndPreserveDemoDenominator() throws Exception {
        var f=activated();for(int i=0;i<7;i++)upload(f.learner,sample(i,f));var owner=login(usernameA);var before=withoutGenerated(summary(owner,f.student,""));
        assertEquals(200,owner.send("PUT","/students/"+f.student+"/plan",json.writeValueAsString(Map.of("entries",List.of(Map.of("activityId","quantity-one-five","activityVersion",1)))),"\"1\"",true).statusCode());
        assertEquals(200,owner.send("PATCH","/students/"+f.student,"{\"archived\":true}","\"1\"",true).statusCode());assertEquals(before,withoutGenerated(summary(owner,f.student,"")));
        var order=summary(owner,f.student,"?activityId=daily-sequences");assertEquals(counts(6,5,5,6,0,1,0,0,0,1),order.get("counts"));assertStates(order,2,0,0,2);ratio(order,"firstCorrectRate","1.000000");ratio(order,"responseCoverage","0.833333");ratio(order,"resolutionRate","1.000000");assertEquals(2,page(owner,f.student,"?activityId=daily-sequences").get("total"));
        var select=summary(owner,f.student,"?activityId=object-recognition");assertEquals(counts(25,10,7,9,2,0,1,13,2,1),select.get("counts"));assertStates(select,1,1,3,1);ratio(select,"firstCorrectRate","0.700000");
        var absent=summary(owner,f.student,"?activityId=valid-absent");assertEquals(zero(),absent.get("counts"));assertNull(absent.get("latestReceivedAt"));assertEquals(0,page(owner,f.student,"?activityId=valid-absent").get("total"));
    }
    @Test void occurrenceFiltersAreUtcHalfOpenAndSubmillisecondExactWithFilteredFreshness() throws Exception {
        var f=activated();var p1=sample(1,f);p1.put("endedAt","2026-10-15T00:00:05.000Z");var r1=upload(f.learner,p1);
        var p2=sample(1,f);p2.put("endedAt","2026-10-15T00:00:05.001Z");var r2=upload(f.learner,p2);
        var old=sample(1,f);old.put("endedAt","1960-01-01T00:00:00Z");var r3=upload(f.learner,old);var owner=login(usernameA);
        String between=range("2026-10-15T08:00:05+08:00","2026-10-15T08:00:05.001+08:00");var onlyFirst=summary(owner,f.student,between);assertStates(onlyFirst,1,0,0,1);assertEquals(r1.get("receivedAt"),onlyFirst.get("latestReceivedAt"));assertEquals(Instant.parse("2026-10-15T00:00:05Z"),Instant.parse((String)onlyFirst.get("from")));assertEquals(p1.get("attemptId"),((Map<?,?>)((List<?>)page(owner,f.student,between).get("items")).getFirst()).get("attemptId"));
        String nanos=range("2026-10-15T00:00:05.000000001Z","2026-10-15T00:00:05.001000001Z");var onlySecond=summary(owner,f.student,nanos);assertStates(onlySecond,1,0,0,1);assertEquals(r2.get("receivedAt"),onlySecond.get("latestReceivedAt"));assertEquals(Instant.parse("2026-10-15T00:00:05.000000001Z"),Instant.parse((String)onlySecond.get("from")));assertEquals(p2.get("attemptId"),((Map<?,?>)((List<?>)page(owner,f.student,nanos).get("items")).getFirst()).get("attemptId"));
        assertEquals(zero(),summary(owner,f.student,range("2026-10-15T00:00:05.000000001Z","2026-10-15T00:00:05.000999999Z")).get("counts"));
        var upper=summary(owner,f.student,"?to="+encode("2026-10-15T00:00:05.001Z"));assertStates(upper,2,0,0,2);assertEquals(r3.get("receivedAt"),upper.get("latestReceivedAt"));assertNull(upper.get("from"));
        var lower=summary(owner,f.student,"?from="+encode("2026-10-15T00:00:05.001Z"));assertStates(lower,1,0,0,1);assertNull(lower.get("to"));
        assertEquals(old.get("attemptId"),((Map<?,?>)((List<?>)page(owner,f.student,"?from="+encode("1959-12-31T23:59:59.999999999Z")+"&to="+encode("1960-01-01T00:00:00.000000001Z")).get("items")).getFirst()).get("attemptId"));
    }
    @Test void stablePagesUseOccurredTimeThenDatabaseUuidOrderAndFarPageKeepsTotal() throws Exception {
        var f=activated();var expected=new ArrayList<Map<String,Object>>();
        for(int n=0;n<55;n++){var p=sample(1,f);String id=(String)p.get("attemptId");p.put("attemptId",(n%2==0?"a":"1")+id.substring(1));p.put("endedAt",n<50?"2026-10-15T00:00:05Z":"2026-10-16T00:00:05Z");upload(f.learner,p);expected.add(p);}
        expected.sort(Comparator.<Map<String,Object>,Instant>comparing(p->Instant.parse((String)p.get("endedAt"))).thenComparing(p->(String)p.get("attemptId")).reversed());var owner=login(usernameA);var found=new ArrayList<String>();
        for(int page=0;page<3;page++){var result=page(owner,f.student,"?page="+page);assertEquals(55,result.get("total"));assertEquals(20,result.get("pageSize"));assertEquals(page,result.get("page"));for(Object item:(List<?>)result.get("items"))found.add((String)((Map<?,?>)item).get("attemptId"));}
        assertEquals(expected.stream().map(p->(String)p.get("attemptId")).toList(),found);assertEquals(50,((List<?>)page(owner,f.student,"?pageSize=50").get("items")).size());var far=page(owner,f.student,"?page=2147483647&pageSize=50");assertEquals(55,far.get("total"));assertEquals(List.of(),far.get("items"));
    }
    @Test void noAnswerDisclosuresKeepFirstRateNullAndActualCompletionRewardSeparate() throws Exception {
        var f=activated();var hint=sample(3,f);upload(f.learner,hint);var demo=sample(5,f);
        for(Object value:(List<?>)demo.get("items")){var item=(Map<String,Object>)value;item.put("events",List.of(Map.of("seq",1,"kind","DEMO_REVEALED"),Map.of("seq",2,"kind","DEMO_COMPLETED")));}
        upload(f.learner,demo);var owner=login(usernameA);var all=summary(owner,f.student,"");assertNull(all.get("firstCorrectRate"));assertStates(all,1,0,1,1);assertEquals(counts(8,0,0,3,1,3,0,4,1,0),all.get("counts"));ratio(all,"responseCoverage","0.000000");ratio(all,"resolutionRate","0.375000");
        var order=summary(owner,f.student,"?activityId=daily-sequences");assertNull(order.get("firstCorrectRate"));ratio(order,"completionRate","1.000000");assertEquals(1,order.get("rewardCount"));
    }
    @Test void permissionsMalformedQueriesAndInvalidFiltersDoNotTouchDeniedSessionOrLearningRows() throws Exception {
        var f=activated();upload(f.learner,sample(1,f));var owner=login(usernameA);var other=login(usernameB);String hash=credentials.hash(owner.cookie.split("=",2)[1]),session=text("SELECT md5(to_jsonb(s)::text) FROM browser_session s WHERE credential_hash='"+hash+"'"),before=fingerprint(f.student);
        for(String suffix:List.of("/summary","/attempts","/contexts")){String path="/students/"+f.student+suffix;code(401,"AUTH_REQUIRED",new State().send("GET",path,null,null,false));code(403,"ROLE_FORBIDDEN",f.learner.send("GET",path,null,null,false));code(404,"RESOURCE_NOT_FOUND",other.send("GET",path,null,null,false));code(404,"RESOURCE_NOT_FOUND",owner.send("GET","/students/"+UUID.randomUUID()+suffix,null,null,false));
            for(String value:List.of("2026-10-15T00:00:05","2026-02-29T00:00:00Z","2026-10-15T00:00:05+24:00","2026-10-15T00:00:05+00:60","9999-12-31T23:59:59-00:01"," 2026-10-15T00:00:05Z","2026-10-15T00:00:05.0000000001Z"))code(422,"VALIDATION_FAILED",owner.send("GET",path+"?from="+encode(value),null,null,false));
            for(String query:List.of(range("2026-10-15T00:00:05Z","2026-10-15T00:00:05Z"),range("2026-10-16T00:00:05Z","2026-10-15T00:00:05Z"),"?activityId=","?activityId=UPPER","?activityId=invalid_slug"))code(422,"VALIDATION_FAILED",owner.send("GET",path+query,null,null,false));
            for(String query:List.of("?unknown=1","?activityId=object-recognition&activityId=daily-sequences","?from=a&from=b"))code(400,"MALFORMED_REQUEST",owner.send("GET",path+query,null,null,false));
        }
        for(String query:List.of("?page=-1","?pageSize=0","?pageSize=51","?page=2147483648"))code(422,"VALIDATION_FAILED",owner.send("GET","/students/"+f.student+"/attempts"+query,null,null,false));
        for(String query:List.of("?page=1.0","?page=invalid","?page=1&page=2"))code(400,"MALFORMED_REQUEST",owner.send("GET","/students/"+f.student+"/attempts"+query,null,null,false));
        assertEquals(session,text("SELECT md5(to_jsonb(s)::text) FROM browser_session s WHERE credential_hash='"+hash+"'"));assertEquals(before,fingerprint(f.student));
    }
    @Test void summaryIsOneRealStatementSnapshotWhenAnotherSessionCommitsDuringResponse() throws Exception {snapshotRace("summary");}
    @Test void pageAndTotalAreOneRealStatementSnapshotWhenAnotherSessionCommitsDuringResponse() throws Exception {snapshotRace("list");}
    private void snapshotRace(String operation) throws Exception {
        var f=activated();var first=sample(1,f);var original=upload(f.learner,first);var owner=login(usernameA);probe.reset();var reached=new java.util.concurrent.CountDownLatch(1);var release=new java.util.concurrent.CountDownLatch(1);var once=new java.util.concurrent.atomic.AtomicBoolean();
        probe.after=id->{if(id.endsWith("."+operation) && once.compareAndSet(false,true)){reached.countDown();try{if(!release.await(8,java.util.concurrent.TimeUnit.SECONDS))throw new IllegalStateException("Owned report snapshot barrier timed out");}catch(InterruptedException failure){Thread.currentThread().interrupt();throw new IllegalStateException("Owned report snapshot interrupted",failure);}}};
        var executor=java.util.concurrent.Executors.newSingleThreadExecutor();
        try{var response=executor.submit(()->owner.send("GET","/students/"+f.student+(operation.equals("summary")?"/summary":"/attempts"),null,null,false));assertTrue(reached.await(8,java.util.concurrent.TimeUnit.SECONDS));var next=upload(f.learner,sample(1,f));release.countDown();var actual=response.get(15,java.util.concurrent.TimeUnit.SECONDS);assertEquals(200,actual.statusCode());var result=body(actual);assertEquals(1,probe.calls(operation));
            if(operation.equals("summary")){assertStates(result,1,0,0,1);assertEquals(5,((Map<?,?>)result.get("counts")).get("plannedItems"));assertEquals(original.get("receivedAt"),result.get("latestReceivedAt"));probe.reset();var fresh=summary(owner,f.student,"");assertStates(fresh,2,0,0,2);assertEquals(10,((Map<?,?>)fresh.get("counts")).get("plannedItems"));assertEquals(next.get("receivedAt"),fresh.get("latestReceivedAt"));}
            else{assertEquals(1,result.get("total"));assertEquals(1,((List<?>)result.get("items")).size());assertEquals(first.get("attemptId"),((Map<?,?>)((List<?>)result.get("items")).getFirst()).get("attemptId"));probe.reset();var fresh=page(owner,f.student,"");assertEquals(2,fresh.get("total"));assertEquals(2,((List<?>)fresh.get("items")).size());}
            assertEquals(1,probe.calls(operation));
        }finally{release.countDown();probe.reset();executor.shutdownNow();}
    }
    @Test void reportQueriesDoNotReinterpretEvidenceWithCurrentValidatorOrWriteLearningFacts() throws Exception {
        var f=activated();var p=sample(1,f);upload(f.learner,p);var owner=login(usernameA);String before=fingerprint(f.student);
        org.mockito.Mockito.doThrow(new IllegalStateException("Owned validator fault")).when(validation).validate(org.mockito.ArgumentMatchers.any(),org.mockito.ArgumentMatchers.any(),org.mockito.ArgumentMatchers.any());
        try{assertStates(summary(owner,f.student,""),1,0,0,1);assertEquals(1,page(owner,f.student,"").get("total"));assertEquals(200,owner.send("GET","/attempts/"+p.get("attemptId"),null,null,false).statusCode());assertEquals(before,fingerprint(f.student));var fresh=sample(1,f);code(500,"INTERNAL_ERROR",f.learner.send("PUT","/attempts/"+fresh.get("attemptId"),json.writeValueAsString(fresh),null,true));assertEquals(0,scalar("SELECT count(*) FROM attempt WHERE id='"+fresh.get("attemptId")+"'::uuid"));}
        finally{org.mockito.Mockito.reset(validation);}
    }
    @Test void v5ReplacesBothExistingIndexDefinitionsAndSqlProjectionAlsoEnforcesOwner() throws Exception {
        var f=activated();upload(f.learner,sample(1,f));assertEquals(1,scalar("SELECT count(*) FROM flyway_schema_history WHERE version='5' AND success"));assertEquals(1,scalar("SELECT count(*) FROM flyway_schema_history WHERE version='8' AND success"));assertEquals(3,scalar("SELECT count(*) FROM pg_indexes WHERE schemaname='public' AND tablename='attempt' AND indexname IN ('attempt_student_ended_idx','attempt_student_activity_ended_idx','attempt_context_activity_idx')"));
        assertTrue(text("SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND indexname='attempt_student_ended_idx'").contains("INCLUDE (activity_id, activity_version, state, received_at, active_ms, counts_json, context_id)"));assertTrue(text("SELECT indexdef FROM pg_indexes WHERE schemaname='public' AND indexname='attempt_student_activity_ended_idx'").contains("INCLUDE (activity_version, state, received_at, active_ms, counts_json, context_id)"));
        assertEquals(3,scalar("SELECT indnkeyatts FROM pg_index WHERE indexrelid='attempt_student_ended_idx'::regclass"));assertEquals(4,scalar("SELECT indnkeyatts FROM pg_index WHERE indexrelid='attempt_student_activity_ended_idx'::regclass"));
        probe.reset();var denied=progress.summary(teacherB.toString(),f.student,null,null,null);assertEquals(zero(),json.readValue(denied.countsJson(),Map.class));assertEquals(0,progress.list(teacherB.toString(),f.student,null,null,null,20,0).total());assertEquals(0,progress.listContexts(teacherB.toString(),f.student,null,null,null,20,0).total());assertEquals(1,probe.calls("summary"));assertEquals(1,probe.calls("list"));assertEquals(1,probe.calls("listContexts"));
        try(var c=database.getConnection()){c.setAutoCommit(false);try(var s=c.createStatement()){s.execute("SET LOCAL enable_seqscan=false");s.execute("SET LOCAL enable_bitmapscan=false");for(boolean activity:List.of(false,true)){String query="EXPLAIN(COSTS OFF) SELECT id,context_id,ended_at,activity_id,activity_version,state,received_at,active_ms,counts_json FROM attempt WHERE student_id='"+f.student+"'::uuid"+(activity?" AND activity_id='object-recognition'":"")+" ORDER BY ended_at DESC,id DESC";String plan="";try(var r=s.executeQuery(query)){while(r.next())plan+=r.getString(1)+"\n";}assertTrue(plan.contains("Index Only Scan"),"Covering projection must be index-only eligible; this forced eligibility probe is not a production performance benchmark");}}finally{c.rollback();}}
    }

    @Test void closedPlannedSessionOneOfThreeReportsThirtyThreePercentAndContextHistoryMatchesEverySlot() throws Exception {
        var owner=login(usernameA);String student=create(owner,"Planned Session Demo");
        var plan=body(owner.send("PUT","/students/"+student+"/plan",json.writeValueAsString(Map.of("entries",List.of(
                Map.of("activityId","object-recognition","activityVersion",1),
                Map.of("activityId","quantity-one-five","activityVersion",1),
                Map.of("activityId","daily-sequences","activityVersion",1)))),"\"0\"",true));
        String revision=(String)plan.get("revisionId"),ctx1=UUID.randomUUID().toString(),device=UUID.randomUUID().toString();
        ensureDeviceHeadroom(owner);
        var tok1=owner.send("POST","/classroom/pairing-tokens","{\"suggestedLabel\":\"Report Tablet 1\"}",null,true);assertEquals(201,tok1.statusCode());
        var learner=new State();learner.csrf=(String)body(learner.send("GET","/auth/csrf",null,null,false)).get("token");
        var pair1=learner.send("POST","/kiosk/pair",json.writeValueAsString(Map.of("code",body(tok1).get("shortCode"),"deviceId",device)),null,true);assertEquals(200,pair1.statusCode());
        learner.csrf=(String)body(learner.send("GET","/auth/csrf",null,null,false)).get("token");
        String classroomDevice1=(String)body(pair1).get("classroomDeviceId");

        // Prepare and cancel/release an unactivated PREPARED context first to verify unactivated sessions are excluded from reporting
        String preparedOnly=UUID.randomUUID().toString();
        assertEquals(201,owner.send("POST","/classroom/devices/"+classroomDevice1+"/assign",json.writeValueAsString(Map.of("studentId",student,"contextId",preparedOnly)),null,true).statusCode());
        assertEquals(200,owner.send("POST","/classroom/devices/"+classroomDevice1+"/release","{\"force\":false}",null,true).statusCode());

        var prep1=owner.send("POST","/classroom/devices/"+classroomDevice1+"/assign",json.writeValueAsString(Map.of("studentId",student,"contextId",ctx1)),null,true);assertEquals(201,prep1.statusCode());
        String digest1=(String)((Map<?,?>)body(prep1).get("context")).get("bundleDigest");
        assertEquals(200,learner.send("POST","/kiosk/contexts/"+ctx1+"/activate",json.writeValueAsString(Map.of("bundleDigest",digest1)),null,true).statusCode());
        var completedPayload=sample(1,new Fixture(learner,student,ctx1,device,digest1,Map.of()));
        upload(learner,completedPayload);
        var whileActive=summary(owner,student,"");
        assertEquals(0,whileActive.get("plannedActivityCount"));assertNull(whileActive.get("sessionCompletionRate"));ratio(whileActive,"completionRate","1.000000");
        assertEquals(200,owner.send("POST","/classroom/devices/"+classroomDevice1+"/release","{\"force\":true}",null,true).statusCode());
        probe.reset();
        var afterClose=summary(owner,student,"");
        assertEquals(1,probe.calls("summary"));
        summaryShape(afterClose);
        assertEquals(3,afterClose.get("plannedActivityCount"));
        assertEquals(1,afterClose.get("completedActivityCount"));
        assertEquals(2,afterClose.get("unstartedActivityCount"));
        ratio(afterClose,"sessionCompletionRate","0.333333");
        ratio(afterClose,"completionRate","0.333333");
        var filteredCompleted=summary(owner,student,"?activityId=object-recognition");
        assertEquals(1,filteredCompleted.get("plannedActivityCount"));assertEquals(1,filteredCompleted.get("completedActivityCount"));assertEquals(0,filteredCompleted.get("unstartedActivityCount"));ratio(filteredCompleted,"completionRate","1.000000");
        var filteredUnstarted=summary(owner,student,"?activityId=quantity-one-five");
        assertEquals(1,filteredUnstarted.get("plannedActivityCount"));assertEquals(0,filteredUnstarted.get("completedActivityCount"));assertEquals(1,filteredUnstarted.get("unstartedActivityCount"));ratio(filteredUnstarted,"completionRate","0.000000");
        probe.reset();
        var ctxResp=owner.send("GET","/students/"+student+"/contexts",null,null,false);
        assertEquals(200,ctxResp.statusCode(),ctxResp.body());
        assertEquals(1,probe.calls("listContexts"));
        var ctxPage=body(ctxResp);
        assertEquals(Set.of("items","page","pageSize","total"),ctxPage.keySet());
        assertEquals(1,ctxPage.get("total"));
        var items=(List<?>)ctxPage.get("items");assertEquals(1,items.size());
        var item=(Map<?,?>)items.getFirst();
        assertEquals(ctx1,item.get("contextId"));assertEquals("CLOSED",item.get("status"));assertEquals(revision,item.get("planRevisionId"));
        assertEquals("en",item.get("language"));assertNotNull(item.get("activatedAt"));assertNotNull(item.get("closedAt"));
        assertEquals(3,item.get("plannedActivityCount"));assertEquals(1,item.get("completedActivityCount"));assertEquals(2,item.get("unstartedActivityCount"));
        var slots=(List<?>)item.get("activities");assertEquals(3,slots.size());
        var s1=(Map<?,?>)slots.get(0);assertEquals(1,s1.get("position"));assertEquals("object-recognition",s1.get("activityId"));assertEquals("completed",s1.get("status"));assertEquals(completedPayload.get("attemptId"),s1.get("attemptId"));assertNotNull(s1.get("occurredAt"));
        var s2=(Map<?,?>)slots.get(1);assertEquals(2,s2.get("position"));assertEquals("quantity-one-five",s2.get("activityId"));assertEquals("unstarted",s2.get("status"));assertNull(s2.get("attemptId"));assertNull(s2.get("occurredAt"));
        var s3=(Map<?,?>)slots.get(2);assertEquals(3,s3.get("position"));assertEquals("daily-sequences",s3.get("activityId"));assertEquals("unstarted",s3.get("status"));assertNull(s3.get("attemptId"));assertNull(s3.get("occurredAt"));
    }

    @org.springframework.boot.test.context.TestConfiguration(proxyBeanMethods=false)
    static class ProbeConfiguration {@org.springframework.context.annotation.Bean ReportProbe reportProbe(){return new ReportProbe();}}
    @org.apache.ibatis.plugin.Intercepts(@org.apache.ibatis.plugin.Signature(type=org.apache.ibatis.executor.Executor.class,method="query",args={org.apache.ibatis.mapping.MappedStatement.class,Object.class,org.apache.ibatis.session.RowBounds.class,org.apache.ibatis.session.ResultHandler.class}))
    static class ReportProbe implements org.apache.ibatis.plugin.Interceptor {
        final java.util.concurrent.ConcurrentMap<String,java.util.concurrent.atomic.AtomicInteger> counts=new java.util.concurrent.ConcurrentHashMap<>();volatile java.util.function.Consumer<String> after;
        public Object intercept(org.apache.ibatis.plugin.Invocation call) throws Throwable {
            String id=((org.apache.ibatis.mapping.MappedStatement)call.getArgs()[0]).getId();boolean report=id.startsWith("edu.usm.ppdk.infrastructure.dao.IProgressDao.");if(report)counts.computeIfAbsent(id,k->new java.util.concurrent.atomic.AtomicInteger()).incrementAndGet();
            Object result=call.proceed();var hook=after;if(report && hook!=null)hook.accept(id);return result;
        }
        int calls(String operation){return counts.getOrDefault("edu.usm.ppdk.infrastructure.dao.IProgressDao."+operation,new java.util.concurrent.atomic.AtomicInteger()).get();}
        void reset(){counts.clear();after=null;}
    }

    private record Fixture(State learner,String student,String context,String device,String digest,Map<?,?> bundle) { }
    private Fixture activated() throws Exception {
        var a=login(usernameA);ensureDeviceHeadroom(a);
        String student=create(a,"Report Demo");body(a.send("PUT","/students/"+student+"/plan",json.writeValueAsString(Map.of("entries",List.of(Map.of("activityId","object-recognition","activityVersion",1),Map.of("activityId","daily-sequences","activityVersion",1)))),"\"0\"",true));
        String context=UUID.randomUUID().toString(),device=UUID.randomUUID().toString();
        var tokenResp=a.send("POST","/classroom/pairing-tokens","{\"suggestedLabel\":\"Report Tablet\"}",null,true);assertEquals(201,tokenResp.statusCode());
        var kiosk=new State();kiosk.csrf=(String)body(kiosk.send("GET","/auth/csrf",null,null,false)).get("token");
        var pairResp=kiosk.send("POST","/kiosk/pair",json.writeValueAsString(Map.of("code",body(tokenResp).get("shortCode"),"deviceId",device)),null,true);assertEquals(200,pairResp.statusCode());
        kiosk.csrf=(String)body(kiosk.send("GET","/auth/csrf",null,null,false)).get("token");
        String classroomDevice=(String)body(pairResp).get("classroomDeviceId");
        var assigned=a.send("POST","/classroom/devices/"+classroomDevice+"/assign",json.writeValueAsString(Map.of("studentId",student,"contextId",context)),null,true);assertEquals(201,assigned.statusCode());
        String digest=(String)((Map<?,?>)body(assigned).get("context")).get("bundleDigest");
        var bundle=body(a.send("GET","/learning-contexts/"+context+"/bundle",null,null,false));
        assertEquals(200,kiosk.send("POST","/kiosk/contexts/"+context+"/activate",json.writeValueAsString(Map.of("bundleDigest",digest)),null,true).statusCode());
        return new Fixture(kiosk,student,context,device,digest,bundle);
    }
    private void ensureDeviceHeadroom(State owner) throws Exception {
        var items=(List<?>)body(owner.send("GET","/classroom/devices",null,null,false)).get("devices");
        while(items.size()>=8){
            String oldest=(String)((Map<?,?>)items.getFirst()).get("classroomDeviceId");
            assertEquals(204,owner.send("DELETE","/classroom/devices/"+oldest,null,null,true).statusCode());
            items=(List<?>)body(owner.send("GET","/classroom/devices",null,null,false)).get("devices");
        }
    }
    private List<Map<?,?>> gold() throws Exception {try(var input=getClass().getClassLoader().getResourceAsStream("evidence-fixtures/golden-attempts.json")){return ((List<?>)json.readValue(input,Map.class).get("cases")).stream().<Map<?,?>>map(v->(Map<?,?>)v).toList();}}
    private Map<String,Object> sample(int index,Fixture f) throws Exception {Map<String,Object> p=json.readValue(json.writeValueAsString(gold().get(index).get("request")),Map.class);p.put("attemptId",UUID.randomUUID().toString());p.put("contextId",f.context);p.put("deviceId",f.device);return p;}
    private Map<?,?> upload(State state,Map<String,Object> p) throws Exception{var r=state.send("PUT","/attempts/"+p.get("attemptId"),json.writeValueAsString(p),null,true);assertEquals(201,r.statusCode());return body(r);}
    private Map<?,?> summary(State s,String student,String query) throws Exception {var r=s.send("GET","/students/"+student+"/summary"+query,null,null,false);assertEquals(200,r.statusCode(),r.body());return body(r);}
    private Map<?,?> page(State s,String student,String query) throws Exception {var r=s.send("GET","/students/"+student+"/attempts"+query,null,null,false);assertEquals(200,r.statusCode(),r.body());var p=body(r);assertEquals(Set.of("items","page","pageSize","total"),p.keySet());return p;}
    private void summaryShape(Map<?,?> p){assertEquals(Set.of("studentId","generatedAt","latestReceivedAt","from","to","counts","completedCount","finishedWithSkipsCount","endedEarlyCount","rewardCount","completionRate","firstCorrectRate","responseCoverage","resolutionRate","adultAssistance","otherDeviceSyncState","plannedActivityCount","completedActivityCount","unstartedActivityCount","sessionCompletionRate"),p.keySet());assertEquals("UNKNOWN",p.get("adultAssistance"));assertEquals("UNKNOWN",p.get("otherDeviceSyncState"));}
    private void assertStates(Map<?,?> p,int complete,int skip,int early,int reward){assertEquals(complete,p.get("completedCount"));assertEquals(skip,p.get("finishedWithSkipsCount"));assertEquals(early,p.get("endedEarlyCount"));assertEquals(reward,p.get("rewardCount"));}
    private void ratio(Map<?,?> p,String key,String expected){assertEquals(0,new java.math.BigDecimal(expected).compareTo(new java.math.BigDecimal(p.get(key).toString())));}
    private Map<?,?> withoutGenerated(Map<?,?> p){var copy=new LinkedHashMap<Object,Object>(p);copy.remove("generatedAt");return copy;}
    private Map<String,Integer> counts(int planned,int submitted,int first,int resolved,int hinted,int demo,int skipped,int unopened,int unfinished,int replays){return Map.of("plannedItems",planned,"firstSubmitted",submitted,"firstCorrectUnassisted",first,"resolvedItems",resolved,"hintedItems",hinted,"demonstratedItems",demo,"skippedItems",skipped,"unattemptedItems",unopened,"unfinishedItems",unfinished,"replayCount",replays);}
    private Map<String,Integer> allCounts(){return counts(31,15,12,15,2,1,1,13,2,2);}
    private Map<String,Integer> zero(){return counts(0,0,0,0,0,0,0,0,0,0);}
    private String encode(String value){return java.net.URLEncoder.encode(value,java.nio.charset.StandardCharsets.UTF_8);}
    private String range(String from,String to){return "?from="+encode(from)+"&to="+encode(to);}
    private String create(State state,String alias) throws Exception {var r=state.send("POST","/students",json.writeValueAsString(Map.of("alias",alias,"avatarKey","AVATAR_1","settings",Map.of("optionCount",3,"soundEnabled",false,"celebrationEnabled",false,"rewardKind","STAR"))),null,true);assertEquals(201,r.statusCode());return (String)body(r).get("id");}
    private Map<?,?> body(HttpResponse<String> response){return json.readValue(response.body(),Map.class);}
    private void code(int status,String code,HttpResponse<String> response){assertEquals(status,response.statusCode(),response.body());assertEquals(code,body(response).get("code"));assertEquals("no-store",response.headers().firstValue("Cache-Control").orElseThrow());if(status==422)assertFalse(((List<?>)body(response).get("fieldErrors")).isEmpty());}
    private long scalar(String query) throws Exception {try(var c=database.getConnection();var s=c.createStatement();var r=s.executeQuery(query)){assertTrue(r.next());return r.getLong(1);}}
    private String text(String query) throws Exception {try(var c=database.getConnection();var s=c.createStatement();var r=s.executeQuery(query)){assertTrue(r.next());return r.getString(1);}}
    private String fingerprint(String student) throws Exception {return text("SELECT md5(jsonb_build_object('contexts',(SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM learning_context c WHERE student_id='"+student+"'::uuid),'attempts',(SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM attempt a WHERE student_id='"+student+"'::uuid),'items',(SELECT jsonb_agg(to_jsonb(i) ORDER BY i.attempt_id,i.position) FROM item_result i JOIN attempt a ON a.id=i.attempt_id WHERE a.student_id='"+student+"'::uuid),'rewards',(SELECT jsonb_agg(to_jsonb(r) ORDER BY r.attempt_id) FROM reward_grant r JOIN attempt a ON a.id=r.attempt_id WHERE a.student_id='"+student+"'::uuid))::text)");}
    private State login(String username) throws Exception {var s=new State();s.csrf=(String)body(s.send("GET","/auth/csrf",null,null,false)).get("token");assertEquals(200,s.send("POST","/auth/login",json.writeValueAsString(Map.of("username",username,"password",password)),null,true).statusCode());s.csrf=(String)body(s.send("GET","/auth/csrf",null,null,false)).get("token");return s;}
    private class State {
        String cookie,csrf;
        HttpResponse<String> send(String method,String path,String body,String etag,boolean proof) throws Exception {
            var request=HttpRequest.newBuilder(URI.create(base+path)).timeout(Duration.ofSeconds(20));if(cookie!=null)request.header("Cookie",cookie);if(proof && csrf!=null)request.header("X-CSRF-TOKEN",csrf);if(etag!=null)request.header("If-Match",etag);if(body!=null)request.header("Content-Type","application/json");request.method(method,body==null?HttpRequest.BodyPublishers.noBody():HttpRequest.BodyPublishers.ofString(body));var response=client.send(request.build(),HttpResponse.BodyHandlers.ofString());response.headers().firstValue("Set-Cookie").ifPresent(v->cookie=v.split(";",2)[0]);return response;
        }
    }
}
