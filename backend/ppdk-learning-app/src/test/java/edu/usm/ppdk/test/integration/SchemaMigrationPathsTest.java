package edu.usm.ppdk.test.integration;

import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import tools.jackson.databind.json.JsonMapper;
import javax.sql.DataSource;
import java.io.PrintWriter;
import java.lang.reflect.InvocationTargetException;
import java.nio.file.*;
import java.sql.*;
import java.time.Instant;
import java.util.*;
import java.util.logging.Logger;
import static org.junit.jupiter.api.Assertions.*;

/** 新数据库与新schema分别隔离真实空库/V1升级，保留供复核；不clean/repair/drop或修改public数据。 */
@EnabledIfEnvironmentVariable(named="SERVICE_DB_IT",matches="true")
@ActiveProfiles({"test","db"})
@SpringBootTest
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class SchemaMigrationPathsTest {
    @Autowired DataSource current;
    final JsonMapper json=JsonMapper.builder().build();final List<Map<String,Object>> paths=new ArrayList<>();
    final Set<String> business=Set.of("teacher","system_secret","student_profile","browser_session","activity_version","activity_localization","learning_plan","plan_revision","plan_entry","learning_context","attempt","item_result","reward_grant","classroom_device","device_pairing_token","device_live_state","device_help_request");
    @AfterAll void retain() throws Exception {Files.writeString(Path.of("target/b16-migration-results.json"),json.writeValueAsString(Map.of("paths",paths,"limits",List.of("Owned IT parent role only; new physical database and schema paths use actual identical Flyway resources/driver.","Sentinel table demonstrates V1 upgrade preserves unrelated schema data; V1 contains no business tables.","Owned uniquelynamed test databases/schemas retained without cleanup; original IT public data/history untouched."))));}
    @Test void actualFreshSchemaMigratesAllNineVersionsAndConstraints() throws Exception {path(false,false);}
    @Test void actualV1SchemaUpgradePreservesSentinelAndIsIdempotent() throws Exception {path(true,false);}

    @Test void actualFreshDatabaseMigratesAllNineVersionsAndConstraints() throws Exception {path(false,true);}
    @Test void actualV1DatabaseUpgradePreservesSentinelAndIsIdempotent() throws Exception {path(true,true);}

    @Test void v5AvatarRetirementPreservesAllAttemptMaterialAndCanonicalBundleDigest() throws Exception {
        try(var c=current.getConnection()) {assertEquals("ppdk_learning_it",c.getCatalog());assertEquals("ppdk_it",c.getMetaData().getUserName());}
        String schema="r3_avatar_"+UUID.randomUUID().toString().replace("-","");
        var parentHistory=history(current);String parentStructure=structure(current,"public");
        try(var c=current.getConnection();var statement=c.createStatement()){statement.execute("CREATE SCHEMA "+schema);}
        DataSource isolated=new SchemaSource("ppdk_learning_it",schema);
        assertEquals(5,migrate(flyway(isolated,schema,"5")));
        var historyBefore=history(isolated);
        var loader=getClass().getClassLoader();
        var codec=new edu.usm.ppdk.infrastructure.adapter.port.ActivityDefinitionCodec();
        var bundles=new edu.usm.ppdk.infrastructure.adapter.port.LearningBundlePort(codec,new edu.usm.ppdk.infrastructure.adapter.port.ContentResourceVerifier(loader));
        Map<?,?> seed;
        try(var input=loader.getResourceAsStream("seed/activities.json")){seed=json.readValue(input,Map.class);}
        var activitiesList=(List<?>)seed.get("activities");
        var selectAct=codec.read(json.writeValueAsString(activitiesList.get(0)));
        var orderAct=codec.read(json.writeValueAsString(activitiesList.get(2)));
        UUID teacher=UUID.randomUUID(),
                studentRetired=UUID.randomUUID(),planRetired=UUID.randomUUID(),revRetired=UUID.randomUUID(),
                ctxPrepared=UUID.randomUUID(),ctxActive=UUID.randomUUID(),ctxClosed=UUID.randomUUID(),
                studentControl=UUID.randomUUID(),planControl=UUID.randomUUID(),revControl=UUID.randomUUID(),
                ctrlPrepared=UUID.randomUUID(),ctrlActive=UUID.randomUUID(),ctrlClosed=UUID.randomUUID(),
                device=UUID.randomUUID(),attemptActive=UUID.randomUUID(),attemptClosed=UUID.randomUUID();
        String alias="Synthetic é😀 \" \\ \n \u000b end";
        var settings=new edu.usm.ppdk.domain.identity.model.valobj.SupportSettingsVO(3,false,true,edu.usm.ppdk.domain.identity.model.valobj.RewardKindVO.STAR);
        var retiredAfterProfile=new edu.usm.ppdk.domain.identity.model.valobj.OwnedStudentSnapshotVO(new edu.usm.ppdk.types.common.StudentId(studentRetired),new edu.usm.ppdk.types.common.TeacherId(teacher),alias,edu.usm.ppdk.domain.identity.model.valobj.AvatarKeyVO.AVATAR_1,settings,false,7);
        var controlProfile=new edu.usm.ppdk.domain.identity.model.valobj.OwnedStudentSnapshotVO(new edu.usm.ppdk.types.common.StudentId(studentControl),new edu.usm.ppdk.types.common.TeacherId(teacher),"Control AVATAR_2",edu.usm.ppdk.domain.identity.model.valobj.AvatarKeyVO.AVATAR_2,settings,false,3);
        var mixedRetiredPlan=new edu.usm.ppdk.domain.curriculum.model.valobj.ExecutablePlanVO(planRetired,revRetired,List.of(selectAct,orderAct));
        var singleRetiredPlan=new edu.usm.ppdk.domain.curriculum.model.valobj.ExecutablePlanVO(planRetired,revRetired,List.of(selectAct));
        var mixedControlPlan=new edu.usm.ppdk.domain.curriculum.model.valobj.ExecutablePlanVO(planControl,revControl,List.of(selectAct,orderAct));

        var prepPrepared=new edu.usm.ppdk.domain.learning.model.entity.PrepareContextCommandEntity(new edu.usm.ppdk.types.common.ContextId(ctxPrepared),retiredAfterProfile.id(),revRetired,7,device);
        var prepActive=new edu.usm.ppdk.domain.learning.model.entity.PrepareContextCommandEntity(new edu.usm.ppdk.types.common.ContextId(ctxActive),retiredAfterProfile.id(),revRetired,7,device);
        var prepClosed=new edu.usm.ppdk.domain.learning.model.entity.PrepareContextCommandEntity(new edu.usm.ppdk.types.common.ContextId(ctxClosed),retiredAfterProfile.id(),revRetired,7,device);
        var expectedPrepared=bundles.freeze(prepPrepared,retiredAfterProfile,mixedRetiredPlan);
        var expectedActive=bundles.freeze(prepActive,retiredAfterProfile,singleRetiredPlan);
        var expectedClosed=bundles.freeze(prepClosed,retiredAfterProfile,mixedRetiredPlan);
        var legacyPrepared=legacyAvatar3Bundle(bundles,expectedPrepared);
        var legacyActive=legacyAvatar3Bundle(bundles,expectedActive);
        var legacyClosed=legacyAvatar3Bundle(bundles,expectedClosed);

        var prepCtrlPrepared=new edu.usm.ppdk.domain.learning.model.entity.PrepareContextCommandEntity(new edu.usm.ppdk.types.common.ContextId(ctrlPrepared),controlProfile.id(),revControl,3,device);
        var prepCtrlActive=new edu.usm.ppdk.domain.learning.model.entity.PrepareContextCommandEntity(new edu.usm.ppdk.types.common.ContextId(ctrlActive),controlProfile.id(),revControl,3,device);
        var prepCtrlClosed=new edu.usm.ppdk.domain.learning.model.entity.PrepareContextCommandEntity(new edu.usm.ppdk.types.common.ContextId(ctrlClosed),controlProfile.id(),revControl,3,device);
        var expectedCtrlPrepared=bundles.freeze(prepCtrlPrepared,controlProfile,mixedControlPlan);
        var expectedCtrlActive=bundles.freeze(prepCtrlActive,controlProfile,mixedControlPlan);
        var expectedCtrlClosed=bundles.freeze(prepCtrlClosed,controlProfile,mixedControlPlan);

        try(var c=isolated.getConnection()) {
            update(c,"INSERT INTO teacher(id,username,password_hash,created_at) VALUES(?,?,'migration-not-for-auth',CURRENT_TIMESTAMP)",teacher,"r3-"+teacher);
            update(c,"INSERT INTO student_profile(id,owner_teacher_id,alias,avatar_key,option_count,celebration_enabled,reward_kind,version,created_at,updated_at) VALUES(?,?,?,'AVATAR_3',3,true,'STAR',7,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",studentRetired,teacher,alias);
            update(c,"INSERT INTO student_profile(id,owner_teacher_id,alias,avatar_key,option_count,celebration_enabled,reward_kind,version,created_at,updated_at) VALUES(?,?,?,'AVATAR_2',3,true,'STAR',3,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",studentControl,teacher,"Control AVATAR_2");
            update(c,"INSERT INTO activity_version(activity_id,version,type,schema_version,locale,title,item_count,definition_json,digest,created_at) VALUES(?,1,?,1,'en',?,?,?::jsonb,?,CURRENT_TIMESTAMP)",selectAct.key().id(),selectAct.type(),selectAct.title(),selectAct.itemCount(),codec.write(selectAct),selectAct.digest());
            update(c,"INSERT INTO activity_version(activity_id,version,type,schema_version,locale,title,item_count,definition_json,digest,created_at) VALUES(?,1,?,1,'en',?,?,?::jsonb,?,CURRENT_TIMESTAMP)",orderAct.key().id(),orderAct.type(),orderAct.title(),orderAct.itemCount(),codec.write(orderAct),orderAct.digest());

            update(c,"INSERT INTO learning_plan(id,student_id,version,created_at,updated_at) VALUES(?,?,0,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",planRetired,studentRetired);
            update(c,"INSERT INTO plan_revision(id,plan_id,revision_number,created_at) VALUES(?,?,1,CURRENT_TIMESTAMP)",revRetired,planRetired);
            update(c,"UPDATE learning_plan SET version=1,current_revision_id=? WHERE id=?",revRetired,planRetired);
            update(c,"INSERT INTO plan_entry(plan_revision_id,position,activity_id,activity_version) VALUES(?,1,?,1)",revRetired,selectAct.key().id());
            update(c,"INSERT INTO plan_entry(plan_revision_id,position,activity_id,activity_version) VALUES(?,2,?,1)",revRetired,orderAct.key().id());

            update(c,"INSERT INTO learning_plan(id,student_id,version,created_at,updated_at) VALUES(?,?,0,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",planControl,studentControl);
            update(c,"INSERT INTO plan_revision(id,plan_id,revision_number,created_at) VALUES(?,?,1,CURRENT_TIMESTAMP)",revControl,planControl);
            update(c,"UPDATE learning_plan SET version=1,current_revision_id=? WHERE id=?",revControl,planControl);
            update(c,"INSERT INTO plan_entry(plan_revision_id,position,activity_id,activity_version) VALUES(?,1,?,1)",revControl,selectAct.key().id());
            update(c,"INSERT INTO plan_entry(plan_revision_id,position,activity_id,activity_version) VALUES(?,2,?,1)",revControl,orderAct.key().id());

            // Student 1 (AVATAR_3): PREPARED (mixed bundle), ACTIVE (single bundle), CLOSED (mixed bundle)
            update(c,"INSERT INTO learning_context(id,owner_teacher_id,student_id,plan_id,plan_revision_id,profile_version,status,device_id,prepare_payload,bundle_json,bundle_digest,created_at) VALUES(?,?,?,?,?,7,'PREPARED',?,?,?::jsonb,?,CURRENT_TIMESTAMP)",ctxPrepared,teacher,studentRetired,planRetired,revRetired,device,bundles.canonicalPrepare(prepPrepared),legacyPrepared[0],legacyPrepared[1]);
            update(c,"INSERT INTO learning_context(id,owner_teacher_id,student_id,plan_id,plan_revision_id,profile_version,status,device_id,prepare_payload,bundle_json,bundle_digest,created_at,activated_at) VALUES(?,?,?,?,?,7,'ACTIVE',?,?,?::jsonb,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",ctxActive,teacher,studentRetired,planRetired,revRetired,device,bundles.canonicalPrepare(prepActive),legacyActive[0],legacyActive[1]);
            update(c,"INSERT INTO learning_context(id,owner_teacher_id,student_id,plan_id,plan_revision_id,profile_version,status,device_id,prepare_payload,bundle_json,bundle_digest,created_at,activated_at,closed_at) VALUES(?,?,?,?,?,7,'CLOSED',?,?,?::jsonb,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",ctxClosed,teacher,studentRetired,planRetired,revRetired,device,bundles.canonicalPrepare(prepClosed),legacyClosed[0],legacyClosed[1]);

            // Student 2 (AVATAR_2 control group): PREPARED, ACTIVE, CLOSED (mixed bundles)
            update(c,"INSERT INTO learning_context(id,owner_teacher_id,student_id,plan_id,plan_revision_id,profile_version,status,device_id,prepare_payload,bundle_json,bundle_digest,created_at) VALUES(?,?,?,?,?,3,'PREPARED',?,?,?::jsonb,?,CURRENT_TIMESTAMP)",ctrlPrepared,teacher,studentControl,planControl,revControl,device,bundles.canonicalPrepare(prepCtrlPrepared),bundles.write(expectedCtrlPrepared),expectedCtrlPrepared.bundleDigest());
            update(c,"INSERT INTO learning_context(id,owner_teacher_id,student_id,plan_id,plan_revision_id,profile_version,status,device_id,prepare_payload,bundle_json,bundle_digest,created_at,activated_at) VALUES(?,?,?,?,?,3,'ACTIVE',?,?,?::jsonb,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",ctrlActive,teacher,studentControl,planControl,revControl,device,bundles.canonicalPrepare(prepCtrlActive),bundles.write(expectedCtrlActive),expectedCtrlActive.bundleDigest());
            update(c,"INSERT INTO learning_context(id,owner_teacher_id,student_id,plan_id,plan_revision_id,profile_version,status,device_id,prepare_payload,bundle_json,bundle_digest,created_at,activated_at,closed_at) VALUES(?,?,?,?,?,3,'CLOSED',?,?,?::jsonb,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",ctrlClosed,teacher,studentControl,planControl,revControl,device,bundles.canonicalPrepare(prepCtrlClosed),bundles.write(expectedCtrlClosed),expectedCtrlClosed.bundleDigest());

            update(c,"INSERT INTO browser_session(id,credential_hash,mode,context_id,csrf_secret,created_at,last_seen_at,expires_at) VALUES(?,?,'LEARNER',?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP+INTERVAL '8 hours')",UUID.randomUUID(),"b".repeat(64),ctxActive,"c".repeat(43));
            update(c,"INSERT INTO attempt(id,context_id,student_id,activity_id,activity_version,device_id,payload_version,started_at,ended_at,received_at,active_ms,end_reason,state,canonical_payload,payload_hash,evidence_json,counts_json) VALUES(?,?,?,?,1,?,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,25,'FINISHED','completed',?,?,?::jsonb,?::jsonb)",attemptActive,ctxActive,studentRetired,selectAct.key().id(),device,"immutable body é😀","d".repeat(64),"{\"events\":[1,2],\"note\":\"raw evidence\"}","{\"correct\":1}");
            update(c,"INSERT INTO item_result(attempt_id,item_id,position,visited,outcome,first_submitted,first_correct_unassisted,hinted,demonstrated,replay_count,active_ms,evidence_json) VALUES(?,'one',1,true,'correct_first',true,true,false,false,0,25,'{\"answer\":\"a\"}'::jsonb)",attemptActive);
            update(c,"INSERT INTO reward_grant(attempt_id,kind,granted_at) VALUES(?,'STAR',CURRENT_TIMESTAMP)",attemptActive);
            update(c,"INSERT INTO attempt(id,context_id,student_id,activity_id,activity_version,device_id,payload_version,started_at,ended_at,received_at,active_ms,end_reason,state,canonical_payload,payload_hash,evidence_json,counts_json) VALUES(?,?,?,?,1,?,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,30,'FINISHED','completed',?,?,?::jsonb,?::jsonb)",attemptClosed,ctxClosed,studentRetired,orderAct.key().id(),device,"immutable closed order body","f".repeat(64),"{\"events\":[3]}","{\"correct\":3}");
            update(c,"INSERT INTO item_result(attempt_id,item_id,position,visited,outcome,first_submitted,first_correct_unassisted,hinted,demonstrated,replay_count,active_ms,evidence_json) VALUES(?,'wash-hands',1,true,'correct_first',true,true,false,false,0,30,'{\"ordered\":[\"c1\",\"c2\",\"c3\"]}'::jsonb)",attemptClosed);
            update(c,"INSERT INTO reward_grant(attempt_id,kind,granted_at) VALUES(?,'STAR',CURRENT_TIMESTAMP)",attemptClosed);
        }
        String attemptsBefore=preservedAttemptMaterial(isolated);
        String retiredProfileBefore=scalar(isolated,"SELECT (to_jsonb(s)-'avatar_key')::text FROM student_profile s WHERE id='"+studentRetired+"'::uuid");
        String controlProfileBefore=scalar(isolated,"SELECT md5(to_jsonb(s)::text) FROM student_profile s WHERE id='"+studentControl+"'::uuid");
        String retiredContextsMetaBefore=scalar(isolated,"SELECT md5(jsonb_agg(to_jsonb(c)-'bundle_json'-'bundle_digest' ORDER BY c.id)::text) FROM learning_context c WHERE student_id='"+studentRetired+"'::uuid");
        String controlContextsBefore=scalar(isolated,"SELECT md5(jsonb_agg(to_jsonb(c) ORDER BY c.id)::text) FROM learning_context c WHERE student_id='"+studentControl+"'::uuid");
        String sessionBefore=scalar(isolated,"SELECT md5(to_jsonb(s)::text) FROM browser_session s");

        var migration=flyway(isolated,schema,"6");assertEquals(1,migrate(migration));
        assertEquals(historyBefore,history(isolated).subList(0,5));assertEquals(attemptsBefore,preservedAttemptMaterial(isolated));
        assertEquals(retiredProfileBefore,scalar(isolated,"SELECT (to_jsonb(s)-'avatar_key')::text FROM student_profile s WHERE id='"+studentRetired+"'::uuid"));
        assertEquals(controlProfileBefore,scalar(isolated,"SELECT md5(to_jsonb(s)::text) FROM student_profile s WHERE id='"+studentControl+"'::uuid"));
        assertEquals(retiredContextsMetaBefore,scalar(isolated,"SELECT md5(jsonb_agg(to_jsonb(c)-'bundle_json'-'bundle_digest' ORDER BY c.id)::text) FROM learning_context c WHERE student_id='"+studentRetired+"'::uuid"));
        assertEquals(controlContextsBefore,scalar(isolated,"SELECT md5(jsonb_agg(to_jsonb(c) ORDER BY c.id)::text) FROM learning_context c WHERE student_id='"+studentControl+"'::uuid"));
        assertEquals(sessionBefore,scalar(isolated,"SELECT md5(to_jsonb(s)::text) FROM browser_session s"));
        assertEquals("AVATAR_1",scalar(isolated,"SELECT avatar_key FROM student_profile WHERE id='"+studentRetired+"'::uuid"));
        assertEquals("AVATAR_2",scalar(isolated,"SELECT avatar_key FROM student_profile WHERE id='"+studentControl+"'::uuid"));

        for(var entry:List.of(Map.entry(ctxPrepared,expectedPrepared),Map.entry(ctxActive,expectedActive),Map.entry(ctxClosed,expectedClosed),
                Map.entry(ctrlPrepared,expectedCtrlPrepared),Map.entry(ctrlActive,expectedCtrlActive),Map.entry(ctrlClosed,expectedCtrlClosed))) {
            var migrated=bundles.read(scalar(isolated,"SELECT bundle_json::text FROM learning_context WHERE id='"+entry.getKey()+"'::uuid"));
            assertEquals(entry.getValue(),migrated);
            assertEquals(entry.getValue().bundleDigest(),scalar(isolated,"SELECT bundle_digest FROM learning_context WHERE id='"+entry.getKey()+"'::uuid"));
        }
        try(var c=isolated.getConnection()){c.setAutoCommit(false);reject(c,"23514","UPDATE student_profile SET avatar_key='AVATAR_3'");c.rollback();}
        assertEquals(0,migrate(migration));assertEquals(attemptsBefore,preservedAttemptMaterial(isolated));
        assertEquals(parentHistory,history(current));assertEquals(parentStructure,structure(current,"public"));
        paths.add(Map.of("status","passed","mode","populated-v5-to-v6","schema",schema,"versions",versions(isolated),"preservation","PREPARED/ACTIVE/CLOSED contexts, multi-activity mixed bundles, AVATAR_2 control group, attempt/item/reward and session fingerprints preserved; Java bundle codec and digest matched"));
    }

    private String[] legacyAvatar3Bundle(edu.usm.ppdk.infrastructure.adapter.port.LearningBundlePort bundles,
                                         edu.usm.ppdk.domain.learning.model.valobj.LearningBundleVO expectedAvatar1) {
        String legacy=bundles.write(expectedAvatar1).replace("AVATAR_1","AVATAR_3");
        Map<String,Object> legacyBody=json.readValue(legacy,Map.class);legacyBody.remove("bundleDigest");
        String legacyDigest=edu.usm.ppdk.infrastructure.adapter.port.ActivityDefinitionCodec.sha256(
                json.writeValueAsString(new TreeMap<>(legacyBody)).getBytes(java.nio.charset.StandardCharsets.UTF_8));
        return new String[]{legacy.replace(expectedAvatar1.bundleDigest(),legacyDigest),legacyDigest};
    }

    @Test void v6WashHandsVisualUpdateMigratesNonHistoricalBundlesAndPreservesClosedHistory() throws Exception {
        try(var c=current.getConnection()) {assertEquals("ppdk_learning_it",c.getCatalog());assertEquals("ppdk_it",c.getMetaData().getUserName());}
        String schema="v7_wash_"+UUID.randomUUID().toString().replace("-","");
        var parentHistory=history(current);String parentStructure=structure(current,"public");
        try(var c=current.getConnection();var statement=c.createStatement()){statement.execute("CREATE SCHEMA "+schema);}
        DataSource isolated=new SchemaSource("ppdk_learning_it",schema);
        assertEquals(6,migrate(flyway(isolated,schema,"6")));
        var historyBefore=history(isolated);
        var loader=getClass().getClassLoader();
        var codec=new edu.usm.ppdk.infrastructure.adapter.port.ActivityDefinitionCodec();
        var verifier=new edu.usm.ppdk.infrastructure.adapter.port.ContentResourceVerifier(loader);
        var bundles=new edu.usm.ppdk.infrastructure.adapter.port.LearningBundlePort(codec,verifier);
        Map<?,?> seed;
        try(var input=loader.getResourceAsStream("seed/activities.json")){seed=json.readValue(input,Map.class);}
        var activitiesList=(List<?>)seed.get("activities");
        var firstAct=codec.read(json.writeValueAsString(activitiesList.get(0)));
        var dailyNew=codec.read(json.writeValueAsString(activitiesList.get(2)));
        String dailyOldJson=codec.write(dailyNew)
                .replace("65e9b64f65bcd266f49eebb5bb500347a8c569f9c288c02b4b8e64c597c8b2f9","d73367e2f5fb4088fad1d039a1757b692a0aab51f79c8777688c3c3f278c56a1")
                .replace("\"bytes\":796","\"bytes\":565")
                .replace("24da13df6cf1853ffb18c5d98e64ec0ee277befda5bdd016d6795b9243d394e0","97d8d0e520e5213b2f8d9428527bd4c8ede4c6abade776f0bfcc0786d2a23802")
                .replace("\"bytes\":1172","\"bytes\":656")
                .replace(dailyNew.digest(),"e6ccde9558c2dfc4403fecf69d00b1c31ee6fe33eff3ad5447189cba8e26c5b5");
        var dailyOld=codec.read(dailyOldJson);
        assertEquals("e6ccde9558c2dfc4403fecf69d00b1c31ee6fe33eff3ad5447189cba8e26c5b5",dailyOld.digest());
        UUID teacher=UUID.randomUUID(),student=UUID.randomUUID(),plan=UUID.randomUUID(),revision=UUID.randomUUID(),
                ctxPrepared=UUID.randomUUID(),ctxActive=UUID.randomUUID(),ctxClosed=UUID.randomUUID(),device=UUID.randomUUID(),attempt=UUID.randomUUID();
        var settings=new edu.usm.ppdk.domain.identity.model.valobj.SupportSettingsVO(3,false,true,edu.usm.ppdk.domain.identity.model.valobj.RewardKindVO.STAR);
        var profile=new edu.usm.ppdk.domain.identity.model.valobj.OwnedStudentSnapshotVO(new edu.usm.ppdk.types.common.StudentId(student),new edu.usm.ppdk.types.common.TeacherId(teacher),"V7 Demo",edu.usm.ppdk.domain.identity.model.valobj.AvatarKeyVO.AVATAR_2,settings,false,1);
        var prepP=new edu.usm.ppdk.domain.learning.model.entity.PrepareContextCommandEntity(new edu.usm.ppdk.types.common.ContextId(ctxPrepared),profile.id(),revision,1,device);
        var prepA=new edu.usm.ppdk.domain.learning.model.entity.PrepareContextCommandEntity(new edu.usm.ppdk.types.common.ContextId(ctxActive),profile.id(),revision,1,device);
        var prepC=new edu.usm.ppdk.domain.learning.model.entity.PrepareContextCommandEntity(new edu.usm.ppdk.types.common.ContextId(ctxClosed),profile.id(),revision,1,device);
        var expectedP=bundles.freeze(prepP,profile,new edu.usm.ppdk.domain.curriculum.model.valobj.ExecutablePlanVO(plan,revision,List.of(firstAct,dailyNew)));
        var expectedA=bundles.freeze(prepA,profile,new edu.usm.ppdk.domain.curriculum.model.valobj.ExecutablePlanVO(plan,revision,List.of(dailyNew)));
        // Build legacy pre-V7 bundle snapshots containing dailyOld (skipping verifyResources since classpath has new SVGs)
        var oldP=new edu.usm.ppdk.domain.learning.model.valobj.LearningBundleVO(prepP.contextId(),expectedP.student(),settings,revision,List.of(firstAct,dailyOld),"0".repeat(64));
        var oldA=new edu.usm.ppdk.domain.learning.model.valobj.LearningBundleVO(prepA.contextId(),expectedA.student(),settings,revision,List.of(dailyOld),"0".repeat(64));
        var oldC=new edu.usm.ppdk.domain.learning.model.valobj.LearningBundleVO(prepC.contextId(),expectedA.student(),settings,revision,List.of(dailyOld),"0".repeat(64));
        String jsonP=rewireDigest(bundles.write(expectedP),dailyNew,dailyOld);
        String jsonA=rewireDigest(bundles.write(expectedA),dailyNew,dailyOld);
        String jsonC=rewireDigest(bundles.write(bundles.freeze(prepC,profile,new edu.usm.ppdk.domain.curriculum.model.valobj.ExecutablePlanVO(plan,revision,List.of(dailyNew)))),dailyNew,dailyOld);
        String digP=(String)json.readValue(jsonP,Map.class).get("bundleDigest");
        String digA=(String)json.readValue(jsonA,Map.class).get("bundleDigest");
        String digC=(String)json.readValue(jsonC,Map.class).get("bundleDigest");
        assertNotEquals(expectedP.bundleDigest(),digP); assertNotEquals(expectedA.bundleDigest(),digA);
        try(var c=isolated.getConnection()) {
            update(c,"INSERT INTO teacher(id,username,password_hash,created_at) VALUES(?,?,'migration-not-for-auth',CURRENT_TIMESTAMP)",teacher,"v7-"+teacher);
            update(c,"INSERT INTO student_profile(id,owner_teacher_id,alias,avatar_key,option_count,celebration_enabled,reward_kind,version,created_at,updated_at) VALUES(?,?,?,'AVATAR_2',3,true,'STAR',1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",student,teacher,"V7 Demo");
            update(c,"INSERT INTO activity_version(activity_id,version,type,schema_version,locale,title,item_count,definition_json,digest,created_at) VALUES(?,1,?,1,'en',?,?,?::jsonb,?,CURRENT_TIMESTAMP)",firstAct.key().id(),firstAct.type(),firstAct.title(),firstAct.itemCount(),codec.write(firstAct),firstAct.digest());
            update(c,"INSERT INTO activity_version(activity_id,version,type,schema_version,locale,title,item_count,definition_json,digest,created_at) VALUES(?,1,?,1,'en',?,?,?::jsonb,?,CURRENT_TIMESTAMP)",dailyOld.key().id(),dailyOld.type(),dailyOld.title(),dailyOld.itemCount(),codec.write(dailyOld),dailyOld.digest());
            update(c,"INSERT INTO learning_plan(id,student_id,version,created_at,updated_at) VALUES(?,?,0,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",plan,student);
            update(c,"INSERT INTO plan_revision(id,plan_id,revision_number,created_at) VALUES(?,?,1,CURRENT_TIMESTAMP)",revision,plan);
            update(c,"UPDATE learning_plan SET version=1,current_revision_id=? WHERE id=?",revision,plan);
            update(c,"INSERT INTO plan_entry(plan_revision_id,position,activity_id,activity_version) VALUES(?,1,?,1)",revision,dailyOld.key().id());
            update(c,"INSERT INTO learning_context(id,owner_teacher_id,student_id,plan_id,plan_revision_id,profile_version,status,device_id,prepare_payload,bundle_json,bundle_digest,created_at) VALUES(?,?,?,?,?,1,'PREPARED',?,?,?::jsonb,?,CURRENT_TIMESTAMP)",ctxPrepared,teacher,student,plan,revision,device,bundles.canonicalPrepare(prepP),jsonP,digP);
            update(c,"INSERT INTO learning_context(id,owner_teacher_id,student_id,plan_id,plan_revision_id,profile_version,status,device_id,prepare_payload,bundle_json,bundle_digest,created_at,activated_at) VALUES(?,?,?,?,?,1,'ACTIVE',?,?,?::jsonb,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",ctxActive,teacher,student,plan,revision,device,bundles.canonicalPrepare(prepA),jsonA,digA);
            update(c,"INSERT INTO learning_context(id,owner_teacher_id,student_id,plan_id,plan_revision_id,profile_version,status,device_id,prepare_payload,bundle_json,bundle_digest,created_at,activated_at,closed_at) VALUES(?,?,?,?,?,1,'CLOSED',?,?,?::jsonb,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",ctxClosed,teacher,student,plan,revision,device,bundles.canonicalPrepare(prepC),jsonC,digC);
            update(c,"INSERT INTO attempt(id,context_id,student_id,activity_id,activity_version,device_id,payload_version,started_at,ended_at,received_at,active_ms,end_reason,state,canonical_payload,payload_hash,evidence_json,counts_json) VALUES(?,?,?,?,1,?,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,25,'FINISHED','completed',?,?,?::jsonb,?::jsonb)",attempt,ctxClosed,student,dailyOld.key().id(),device,"immutable wash-hands body","e".repeat(64),"{\"events\":[1]}","{\"correct\":3}");
            update(c,"INSERT INTO item_result(attempt_id,item_id,position,visited,outcome,first_submitted,first_correct_unassisted,hinted,demonstrated,replay_count,active_ms,evidence_json) VALUES(?,'wash-hands',1,true,'correct_first',true,true,false,false,0,25,'{\"ordered\":[\"c1\",\"c2\",\"c3\"]}'::jsonb)",attempt);
            update(c,"INSERT INTO reward_grant(attempt_id,kind,granted_at) VALUES(?,'STAR',CURRENT_TIMESTAMP)",attempt);
        }
        String attemptsBefore=preservedAttemptMaterial(isolated);
        String closedBefore=scalar(isolated,"SELECT md5(to_jsonb(c)::text) FROM learning_context c WHERE id='"+ctxClosed+"'::uuid");
        var migration=flyway(isolated,schema,"7");assertEquals(1,migrate(migration));
        assertEquals(historyBefore,history(isolated).subList(0,6));
        assertEquals(attemptsBefore,preservedAttemptMaterial(isolated));
        assertEquals(closedBefore,scalar(isolated,"SELECT md5(to_jsonb(c)::text) FROM learning_context c WHERE id='"+ctxClosed+"'::uuid"));
        var migratedAct=codec.read(scalar(isolated,"SELECT definition_json::text FROM activity_version WHERE activity_id='daily-sequences' AND version=1"));
        assertEquals(dailyNew,migratedAct);assertEquals(dailyNew.digest(),scalar(isolated,"SELECT digest FROM activity_version WHERE activity_id='daily-sequences' AND version=1"));
        verifier.verify(migratedAct);
        var migratedP=bundles.read(scalar(isolated,"SELECT bundle_json::text FROM learning_context WHERE id='"+ctxPrepared+"'::uuid"));
        assertEquals(expectedP,migratedP);assertEquals(expectedP.bundleDigest(),scalar(isolated,"SELECT bundle_digest FROM learning_context WHERE id='"+ctxPrepared+"'::uuid"));
        bundles.verifyResources(migratedP);
        var migratedA=bundles.read(scalar(isolated,"SELECT bundle_json::text FROM learning_context WHERE id='"+ctxActive+"'::uuid"));
        assertEquals(expectedA,migratedA);assertEquals(expectedA.bundleDigest(),scalar(isolated,"SELECT bundle_digest FROM learning_context WHERE id='"+ctxActive+"'::uuid"));
        bundles.verifyResources(migratedA);
        assertEquals(0,migrate(migration));
        assertEquals(parentHistory,history(current));assertEquals(parentStructure,structure(current,"public"));
        paths.add(Map.of("status","passed","mode","populated-v6-to-v7","schema",schema,"versions",versions(isolated),"preservation","activity_version + PREPARED/ACTIVE bundles updated with exact canonical digests; CLOSED context and attempt/item/reward untouched"));
    }

    @Test void v7ToV8PreservesClosedLegacyFourKeyBundlesAndRetiresMalayPack() throws Exception {
        try(var c=current.getConnection()) {assertEquals("ppdk_learning_it",c.getCatalog());assertEquals("ppdk_it",c.getMetaData().getUserName());}
        String schema="v8_bilingual_"+UUID.randomUUID().toString().replace("-","");
        var parentHistory=history(current);String parentStructure=structure(current,"public");
        try(var c=current.getConnection();var statement=c.createStatement()){statement.execute("CREATE SCHEMA "+schema);}
        DataSource isolated=new SchemaSource("ppdk_learning_it",schema);
        assertEquals(7,migrate(flyway(isolated,schema,"7")));
        var historyBefore=history(isolated);
        var loader=getClass().getClassLoader();
        var codec=new edu.usm.ppdk.infrastructure.adapter.port.ActivityDefinitionCodec();
        var verifier=new edu.usm.ppdk.infrastructure.adapter.port.ContentResourceVerifier(loader);
        var bundles=new edu.usm.ppdk.infrastructure.adapter.port.LearningBundlePort(codec,verifier);
        Map<?,?> seed;
        try(var input=loader.getResourceAsStream("seed/activities.json")){seed=json.readValue(input,Map.class);}
        var activitiesList=(List<?>)seed.get("activities");
        var enAct=codec.read(json.writeValueAsString(activitiesList.get(0)));
        var retiredAct=codec.read(json.writeValueAsString(activitiesList.get(5)));
        assertEquals("asas-komunikasi-ms",retiredAct.key().id());
        UUID demoA=UUID.randomUUID(),demoB=UUID.randomUUID(),customTeacher=UUID.randomUUID(),
                student=UUID.randomUUID(),plan=UUID.randomUUID(),revision=UUID.randomUUID(),
                ctxClosed=UUID.randomUUID(),device=UUID.randomUUID(),attempt=UUID.randomUUID();
        var settings=new edu.usm.ppdk.domain.identity.model.valobj.SupportSettingsVO(3,false,true,edu.usm.ppdk.domain.identity.model.valobj.RewardKindVO.STAR,"en");
        var profile=new edu.usm.ppdk.domain.identity.model.valobj.OwnedStudentSnapshotVO(new edu.usm.ppdk.types.common.StudentId(student),new edu.usm.ppdk.types.common.TeacherId(demoA),"V8 Closed Student",edu.usm.ppdk.domain.identity.model.valobj.AvatarKeyVO.AVATAR_1,settings,false,1);
        var prepClosed=new edu.usm.ppdk.domain.learning.model.entity.PrepareContextCommandEntity(new edu.usm.ppdk.types.common.ContextId(ctxClosed),profile.id(),revision,1,device);
        var frozen5=bundles.freeze(prepClosed,profile,new edu.usm.ppdk.domain.curriculum.model.valobj.ExecutablePlanVO(plan,revision,List.of(enAct)));
        // Construct authentic legacy pre-V8 4-key settings bundle JSON (without "language") and exact 4-key canonical digest
        @SuppressWarnings("unchecked") Map<String,Object> legacyMap=new TreeMap<>(json.readValue(bundles.write(frozen5),Map.class));
        @SuppressWarnings("unchecked") Map<String,Object> legacySettings=new TreeMap<>((Map<String,Object>)legacyMap.get("settings"));
        legacySettings.remove("language");
        legacyMap.put("settings",legacySettings);
        legacyMap.remove("bundleDigest");
        String legacyDigest=edu.usm.ppdk.infrastructure.adapter.port.ActivityDefinitionCodec.sha256(
                json.writeValueAsString(legacyMap).getBytes(java.nio.charset.StandardCharsets.UTF_8));
        legacyMap.put("bundleDigest",legacyDigest);
        String legacyBundleJson=json.writeValueAsString(legacyMap);
        assertNotEquals(frozen5.bundleDigest(),legacyDigest);
        try(var c=isolated.getConnection()) {
            update(c,"INSERT INTO teacher(id,username,password_hash,created_at) VALUES(?,'demo-a','migration-not-for-auth',CURRENT_TIMESTAMP)",demoA);
            update(c,"INSERT INTO teacher(id,username,password_hash,created_at) VALUES(?,'demo-b','migration-not-for-auth',CURRENT_TIMESTAMP)",demoB);
            update(c,"INSERT INTO teacher(id,username,password_hash,created_at) VALUES(?,?,'migration-not-for-auth',CURRENT_TIMESTAMP)",customTeacher,"custom-"+customTeacher);
            update(c,"INSERT INTO student_profile(id,owner_teacher_id,alias,avatar_key,option_count,celebration_enabled,reward_kind,version,created_at,updated_at) VALUES(?,?,?,'AVATAR_1',3,true,'STAR',1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",student,demoA,"V8 Closed Student");
            update(c,"INSERT INTO activity_version(activity_id,version,type,schema_version,locale,title,item_count,definition_json,digest,created_at) VALUES(?,1,?,1,?,?,?,?::jsonb,?,CURRENT_TIMESTAMP)",enAct.key().id(),enAct.type(),enAct.locale(),enAct.title(),enAct.itemCount(),codec.write(enAct),enAct.digest());
            update(c,"INSERT INTO activity_version(activity_id,version,type,schema_version,locale,title,item_count,definition_json,digest,created_at) VALUES(?,1,?,1,?,?,?,?::jsonb,?,CURRENT_TIMESTAMP)",retiredAct.key().id(),retiredAct.type(),retiredAct.locale(),retiredAct.title(),retiredAct.itemCount(),codec.write(retiredAct),retiredAct.digest());
            update(c,"INSERT INTO learning_plan(id,student_id,version,created_at,updated_at) VALUES(?,?,0,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",plan,student);
            update(c,"INSERT INTO plan_revision(id,plan_id,revision_number,created_at) VALUES(?,?,1,CURRENT_TIMESTAMP)",revision,plan);
            update(c,"UPDATE learning_plan SET version=1,current_revision_id=? WHERE id=?",revision,plan);
            update(c,"INSERT INTO plan_entry(plan_revision_id,position,activity_id,activity_version) VALUES(?,1,?,1)",revision,enAct.key().id());
            update(c,"INSERT INTO learning_context(id,owner_teacher_id,student_id,plan_id,plan_revision_id,profile_version,status,device_id,prepare_payload,bundle_json,bundle_digest,created_at,activated_at,closed_at) VALUES(?,?,?,?,?,1,'CLOSED',?,?,?::jsonb,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",ctxClosed,demoA,student,plan,revision,device,bundles.canonicalPrepare(prepClosed),legacyBundleJson,legacyDigest);
            update(c,"INSERT INTO attempt(id,context_id,student_id,activity_id,activity_version,device_id,payload_version,started_at,ended_at,received_at,active_ms,end_reason,state,canonical_payload,payload_hash,evidence_json,counts_json) VALUES(?,?,?,?,1,?,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,25,'FINISHED','completed',?,?,?::jsonb,?::jsonb)",attempt,ctxClosed,student,enAct.key().id(),device,"immutable v7 attempt","a".repeat(64),"{\"events\":[1]}","{\"correct\":5}");
            update(c,"INSERT INTO item_result(attempt_id,item_id,position,visited,outcome,first_submitted,first_correct_unassisted,hinted,demonstrated,replay_count,active_ms,evidence_json) VALUES(?,'cup',1,true,'correct_first',true,true,false,false,0,25,'{\"choiceId\":\"c1\"}'::jsonb)",attempt);
            update(c,"INSERT INTO reward_grant(attempt_id,kind,granted_at) VALUES(?,'STAR',CURRENT_TIMESTAMP)",attempt);
        }
        String attemptsBefore=preservedAttemptMaterial(isolated);
        String closedBefore=scalar(isolated,"SELECT md5(to_jsonb(c)::text) FROM learning_context c WHERE id='"+ctxClosed+"'::uuid");
        String bundleBefore=scalar(isolated,"SELECT bundle_json::text FROM learning_context WHERE id='"+ctxClosed+"'::uuid");
        var migration=flyway(isolated,schema,"8");assertEquals(1,migrate(migration));
        assertEquals(historyBefore,history(isolated).subList(0,7));
        assertEquals(attemptsBefore,preservedAttemptMaterial(isolated));
        assertEquals(closedBefore,scalar(isolated,"SELECT md5(to_jsonb(c)::text) FROM learning_context c WHERE id='"+ctxClosed+"'::uuid"));
        assertEquals(bundleBefore,scalar(isolated,"SELECT bundle_json::text FROM learning_context WHERE id='"+ctxClosed+"'::uuid"));
        assertEquals("Teacher Demo A",scalar(isolated,"SELECT display_name FROM teacher WHERE id='"+demoA+"'::uuid"));
        assertEquals("Teacher Demo B",scalar(isolated,"SELECT display_name FROM teacher WHERE id='"+demoB+"'::uuid"));
        assertEquals("",scalar(isolated,"SELECT display_name FROM teacher WHERE id='"+customTeacher+"'::uuid"));
        assertEquals("en",scalar(isolated,"SELECT language FROM student_profile WHERE id='"+student+"'::uuid"));
        assertEquals("ACTIVE",scalar(isolated,"SELECT catalog_status FROM activity_version WHERE activity_id='object-recognition' AND version=1"));
        assertEquals("RETIRED",scalar(isolated,"SELECT catalog_status FROM activity_version WHERE activity_id='asas-komunikasi-ms' AND version=1"));
        var readLegacy=bundles.read(scalar(isolated,"SELECT bundle_json::text FROM learning_context WHERE id='"+ctxClosed+"'::uuid"));
        assertEquals("en",readLegacy.settings().language());
        assertEquals(legacyDigest,readLegacy.bundleDigest());
        assertEquals(0,migrate(migration));
        assertEquals(parentHistory,history(current));assertEquals(parentStructure,structure(current,"public"));
        paths.add(Map.of("status","passed","mode","populated-v7-to-v8","schema",schema,"versions",versions(isolated),"preservation","CLOSED 4-key bundle_json and attempt/item/reward byte-identical; demo-a/demo-b display_name backfilled; asas-komunikasi-ms@1 RETIRED; LearningBundlePort reads legacy 4-key bundle cleanly"));
    }

    @Test void v8ToV9RewritesBrowserSessionToThreeModeKioskAddsClassroomTablesAndPreservesHistory() throws Exception {
        try(var c=current.getConnection()) {assertEquals("ppdk_learning_it",c.getCatalog());assertEquals("ppdk_it",c.getMetaData().getUserName());}
        String schema="v9_classroom_"+UUID.randomUUID().toString().replace("-","");
        var parentHistory=history(current);String parentStructure=structure(current,"public");
        try(var c=current.getConnection();var statement=c.createStatement()){statement.execute("CREATE SCHEMA "+schema);}
        DataSource isolated=new SchemaSource("ppdk_learning_it",schema);
        assertEquals(8,migrate(flyway(isolated,schema,"8")));
        var historyBefore=history(isolated);
        var loader=getClass().getClassLoader();
        var codec=new edu.usm.ppdk.infrastructure.adapter.port.ActivityDefinitionCodec();
        var verifier=new edu.usm.ppdk.infrastructure.adapter.port.ContentResourceVerifier(loader);
        var bundles=new edu.usm.ppdk.infrastructure.adapter.port.LearningBundlePort(codec,verifier);
        Map<?,?> seed;
        try(var input=loader.getResourceAsStream("seed/activities.json")){seed=json.readValue(input,Map.class);}
        var enAct=codec.read(json.writeValueAsString(((List<?>)seed.get("activities")).get(0)));
        UUID teacherA=UUID.randomUUID(),teacherB=UUID.randomUUID(),studentA=UUID.randomUUID(),studentB=UUID.randomUUID(),
                planA=UUID.randomUUID(),revA=UUID.randomUUID(),ctxActive=UUID.randomUUID(),ctxClosed=UUID.randomUUID(),
                deviceUuid=UUID.randomUUID(),attemptId=UUID.randomUUID(),
                anonSession=UUID.randomUUID(),teacherSession=UUID.randomUUID(),learnerSession=UUID.randomUUID(),
                classroomDevice=UUID.randomUUID(),unpairedHistorical=UUID.randomUUID(),kioskSession=UUID.randomUUID();
        var settings=new edu.usm.ppdk.domain.identity.model.valobj.SupportSettingsVO(3,false,true,edu.usm.ppdk.domain.identity.model.valobj.RewardKindVO.STAR,"en");
        var profile=new edu.usm.ppdk.domain.identity.model.valobj.OwnedStudentSnapshotVO(new edu.usm.ppdk.types.common.StudentId(studentA),new edu.usm.ppdk.types.common.TeacherId(teacherA),"V9 Student A",edu.usm.ppdk.domain.identity.model.valobj.AvatarKeyVO.AVATAR_1,settings,false,1);
        var prepActive=new edu.usm.ppdk.domain.learning.model.entity.PrepareContextCommandEntity(new edu.usm.ppdk.types.common.ContextId(ctxActive),profile.id(),revA,1,deviceUuid);
        var prepClosed=new edu.usm.ppdk.domain.learning.model.entity.PrepareContextCommandEntity(new edu.usm.ppdk.types.common.ContextId(ctxClosed),profile.id(),revA,1,deviceUuid);
        var frozenActive=bundles.freeze(prepActive,profile,new edu.usm.ppdk.domain.curriculum.model.valobj.ExecutablePlanVO(planA,revA,List.of(enAct)));
        var frozenClosed=bundles.freeze(prepClosed,profile,new edu.usm.ppdk.domain.curriculum.model.valobj.ExecutablePlanVO(planA,revA,List.of(enAct)));
        try(var c=isolated.getConnection()) {
            update(c,"INSERT INTO teacher(id,username,display_name,password_hash,created_at) VALUES(?,?,'Teacher A','migration-not-for-auth',CURRENT_TIMESTAMP)",teacherA,"v9a-"+teacherA);
            update(c,"INSERT INTO teacher(id,username,display_name,password_hash,created_at) VALUES(?,?,'Teacher B','migration-not-for-auth',CURRENT_TIMESTAMP)",teacherB,"v9b-"+teacherB);
            update(c,"INSERT INTO student_profile(id,owner_teacher_id,alias,avatar_key,option_count,celebration_enabled,reward_kind,language,version,created_at,updated_at) VALUES(?,?,?,'AVATAR_1',3,true,'STAR','en',1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",studentA,teacherA,"V9 Student A");
            update(c,"INSERT INTO student_profile(id,owner_teacher_id,alias,avatar_key,option_count,celebration_enabled,reward_kind,language,version,created_at,updated_at) VALUES(?,?,?,'AVATAR_2',2,false,'LEAF','ms',1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",studentB,teacherB,"V9 Student B");
            update(c,"INSERT INTO activity_version(activity_id,version,type,schema_version,locale,title,item_count,definition_json,digest,created_at) VALUES(?,1,?,1,?,?,?,?::jsonb,?,CURRENT_TIMESTAMP)",enAct.key().id(),enAct.type(),enAct.locale(),enAct.title(),enAct.itemCount(),codec.write(enAct),enAct.digest());
            update(c,"INSERT INTO learning_plan(id,student_id,version,created_at,updated_at) VALUES(?,?,0,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",planA,studentA);
            update(c,"INSERT INTO plan_revision(id,plan_id,revision_number,created_at) VALUES(?,?,1,CURRENT_TIMESTAMP)",revA,planA);
            update(c,"UPDATE learning_plan SET version=1,current_revision_id=? WHERE id=?",revA,planA);
            update(c,"INSERT INTO plan_entry(plan_revision_id,position,activity_id,activity_version) VALUES(?,1,?,1)",revA,enAct.key().id());
            update(c,"INSERT INTO learning_context(id,owner_teacher_id,student_id,plan_id,plan_revision_id,profile_version,status,device_id,prepare_payload,bundle_json,bundle_digest,created_at,activated_at) VALUES(?,?,?,?,?,1,'ACTIVE',?,?,?::jsonb,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",ctxActive,teacherA,studentA,planA,revA,deviceUuid,bundles.canonicalPrepare(prepActive),bundles.write(frozenActive),frozenActive.bundleDigest());
            update(c,"INSERT INTO learning_context(id,owner_teacher_id,student_id,plan_id,plan_revision_id,profile_version,status,device_id,prepare_payload,bundle_json,bundle_digest,created_at,activated_at,closed_at) VALUES(?,?,?,?,?,1,'CLOSED',?,?,?::jsonb,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",ctxClosed,teacherA,studentA,planA,revA,deviceUuid,bundles.canonicalPrepare(prepClosed),bundles.write(frozenClosed),frozenClosed.bundleDigest());
            update(c,"INSERT INTO attempt(id,context_id,student_id,activity_id,activity_version,device_id,payload_version,started_at,ended_at,received_at,active_ms,end_reason,state,canonical_payload,payload_hash,evidence_json,counts_json) VALUES(?,?,?,?,1,?,1,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,25,'FINISHED','completed',?,?,?::jsonb,?::jsonb)",attemptId,ctxClosed,studentA,enAct.key().id(),deviceUuid,"immutable v8 attempt","9".repeat(64),"{\"events\":[1]}","{\"correct\":5}");
            update(c,"INSERT INTO item_result(attempt_id,item_id,position,visited,outcome,first_submitted,first_correct_unassisted,hinted,demonstrated,replay_count,active_ms,evidence_json) VALUES(?,'cup',1,true,'correct_first',true,true,false,false,0,25,'{\"choiceId\":\"c1\"}'::jsonb)",attemptId);
            update(c,"INSERT INTO reward_grant(attempt_id,kind,granted_at) VALUES(?,'STAR',CURRENT_TIMESTAMP)",attemptId);
            update(c,"INSERT INTO browser_session(id,credential_hash,mode,teacher_id,context_id,csrf_secret,created_at,last_seen_at,expires_at) VALUES(?,?,'ANONYMOUS',NULL,NULL,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP+INTERVAL '30 minutes')",anonSession,"1".repeat(64),"a".repeat(43));
            update(c,"INSERT INTO browser_session(id,credential_hash,mode,teacher_id,context_id,csrf_secret,created_at,last_seen_at,expires_at) VALUES(?,?,'TEACHER',?,NULL,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP+INTERVAL '8 hours')",teacherSession,"2".repeat(64),teacherA,"b".repeat(43));
            update(c,"INSERT INTO browser_session(id,credential_hash,mode,teacher_id,context_id,csrf_secret,created_at,last_seen_at,expires_at) VALUES(?,?,'LEARNER',NULL,?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP+INTERVAL '8 hours')",learnerSession,"3".repeat(64),ctxActive,"c".repeat(43));
        }
        String attemptsBefore=preservedAttemptMaterial(isolated);
        String contextsBefore=scalar(isolated,"SELECT md5(jsonb_agg(to_jsonb(c) ORDER BY c.id)::text) FROM learning_context c");
        var migration=flyway(isolated,schema,"9");assertEquals(1,migrate(migration));
        assertEquals(historyBefore,history(isolated).subList(0,8));
        assertEquals(business,tables(isolated));
        assertEquals(attemptsBefore,preservedAttemptMaterial(isolated));
        assertEquals(contextsBefore,scalar(isolated,"SELECT md5(jsonb_agg(to_jsonb(c) ORDER BY c.id)::text) FROM learning_context c"));
        assertEquals("0",scalar(isolated,"SELECT count(*) FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='browser_session' AND column_name='context_id'"));
        assertEquals("1",scalar(isolated,"SELECT count(*) FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='browser_session' AND column_name='kiosk_device_id'"));
        assertEquals("2",scalar(isolated,"SELECT count(*) FROM browser_session"));
        assertEquals("0",scalar(isolated,"SELECT count(*) FROM browser_session WHERE id='"+learnerSession+"'::uuid"));
        assertEquals("ANONYMOUS",scalar(isolated,"SELECT mode FROM browser_session WHERE id='"+anonSession+"'::uuid"));
        assertEquals("TEACHER",scalar(isolated,"SELECT mode FROM browser_session WHERE id='"+teacherSession+"'::uuid"));
        try(var c=isolated.getConnection()) {
            c.setAutoCommit(false);
            // Historical UNPAIRED row + active PAIRED row for same browser device_id succeeds (BR-43)
            update(c,"INSERT INTO classroom_device(id,owner_teacher_id,device_id,label,status,paired_at,last_seen_at,unpaired_at,version) VALUES(?,?,?,'Tablet 1','UNPAIRED',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,1)",unpairedHistorical,teacherB,deviceUuid);
            update(c,"INSERT INTO classroom_device(id,owner_teacher_id,device_id,label,status,current_context_id,current_student_id,paired_at,last_seen_at,version) VALUES(?,?,?,'Tablet 1','PAIRED',?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,1)",classroomDevice,teacherA,deviceUuid,ctxActive,studentA);
            reject(c,"23505","INSERT INTO classroom_device(id,owner_teacher_id,device_id,label,status,paired_at,last_seen_at,version) VALUES('"+UUID.randomUUID()+"'::uuid,'"+teacherB+"'::uuid,'"+deviceUuid+"'::uuid,'Dup','PAIRED',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,1)");
            reject(c,"23505","INSERT INTO classroom_device(id,owner_teacher_id,device_id,label,status,current_context_id,current_student_id,paired_at,last_seen_at,version) VALUES('"+UUID.randomUUID()+"'::uuid,'"+teacherA+"'::uuid,'"+UUID.randomUUID()+"'::uuid,'DupContext','PAIRED','"+ctxActive+"'::uuid,'"+studentA+"'::uuid,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,1)");
            reject(c,"23503","INSERT INTO classroom_device(id,owner_teacher_id,device_id,label,status,current_context_id,current_student_id,paired_at,last_seen_at,version) VALUES('"+UUID.randomUUID()+"'::uuid,'"+teacherA+"'::uuid,'"+UUID.randomUUID()+"'::uuid,'CrossTenant','PAIRED','"+ctxClosed+"'::uuid,'"+studentB+"'::uuid,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,1)");
            update(c,"INSERT INTO browser_session(id,credential_hash,mode,teacher_id,kiosk_device_id,csrf_secret,created_at,last_seen_at,expires_at) VALUES(?,?,'KIOSK',NULL,?,?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP+INTERVAL '12 hours')",kioskSession,"4".repeat(64),classroomDevice,"d".repeat(43));
            reject(c,"23514","INSERT INTO browser_session(id,credential_hash,mode,teacher_id,kiosk_device_id,csrf_secret,created_at,last_seen_at,expires_at) VALUES('"+UUID.randomUUID()+"'::uuid,'"+"5".repeat(64)+"','LEARNER',NULL,NULL,'"+"e".repeat(43)+"',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP+INTERVAL '1 hour')");
            reject(c,"23514","INSERT INTO browser_session(id,credential_hash,mode,teacher_id,kiosk_device_id,csrf_secret,created_at,last_seen_at,expires_at) VALUES('"+UUID.randomUUID()+"'::uuid,'"+"6".repeat(64)+"','KIOSK','"+teacherA+"'::uuid,'"+classroomDevice+"'::uuid,'"+"f".repeat(43)+"',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP+INTERVAL '1 hour')");
            c.rollback();
        }
        assertEquals(0,migrate(migration));
        assertEquals(parentHistory,history(current));assertEquals(parentStructure,structure(current,"public"));
        paths.add(Map.of("status","passed","mode","populated-v8-to-v9","schema",schema,"versions",versions(isolated),"preservation","LEARNER sessions purged, ANONYMOUS/TEACHER sessions and all learning_context/attempt/item/reward rows preserved, 4 classroom tables and KIOSK 3-mode constraints active"));
    }

    @Test void v9ToV10AddsStudentResumedAtAndPermitsSessionStoppedReason() throws Exception {
        try(var c=current.getConnection()) {assertEquals("ppdk_learning_it",c.getCatalog());assertEquals("ppdk_it",c.getMetaData().getUserName());}
        String schema="v10_help_"+UUID.randomUUID().toString().replace("-","");
        var parentHistory=history(current);String parentStructure=structure(current,"public");
        try(var c=current.getConnection();var statement=c.createStatement()){statement.execute("CREATE SCHEMA "+schema);}
        DataSource isolated=new SchemaSource("ppdk_learning_it",schema);
        assertEquals(9,migrate(flyway(isolated,schema,"9")));
        var historyBefore=history(isolated);
        UUID teacherId=UUID.randomUUID(),deviceRow=UUID.randomUUID(),rawDevice=UUID.randomUUID(),existingHelp=UUID.randomUUID();
        try(var c=isolated.getConnection()) {
            update(c,"INSERT INTO teacher(id,username,display_name,password_hash,created_at) VALUES(?,?,'V10 Teacher','migration-not-for-auth',CURRENT_TIMESTAMP)",teacherId,"v10-"+teacherId);
            update(c,"INSERT INTO classroom_device(id,owner_teacher_id,device_id,label,status,paired_at,last_seen_at,version) VALUES(?,?,?,'Tablet 1','PAIRED',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,1)",deviceRow,teacherId,rawDevice);
            update(c,"INSERT INTO device_help_request(id,classroom_device_id,owner_teacher_id,status,reason,requested_at) VALUES(?,?,?,'OPEN','learner_button',CURRENT_TIMESTAMP)",existingHelp,deviceRow,teacherId);
        }
        var migration=flyway(isolated,schema,"10");assertEquals(1,migrate(migration));
        assertEquals(historyBefore,history(isolated).subList(0,9));
        assertEquals("1",scalar(isolated,"SELECT count(*) FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='device_help_request' AND column_name='student_resumed_at'"));
        assertNull(scalar(isolated,"SELECT student_resumed_at FROM device_help_request WHERE id='"+existingHelp+"'::uuid"));
        try(var c=isolated.getConnection()) {
            c.setAutoCommit(false);
            update(c,"UPDATE device_help_request SET student_resumed_at=CURRENT_TIMESTAMP(3), reason='session_stopped' WHERE id=?",existingHelp);
            reject(c,"23514","UPDATE device_help_request SET reason='not_a_real_reason' WHERE id='"+existingHelp+"'::uuid");
            c.rollback();
        }
        assertEquals(0,migrate(migration));
        assertEquals(parentHistory,history(current));assertEquals(parentStructure,structure(current,"public"));
        paths.add(Map.of("status","passed","mode","populated-v9-to-v10","schema",schema,"versions",versions(isolated),"preservation","existing device_help_request rows preserved with null student_resumed_at; reason CHECK allows session_stopped and rejects unknown reasons"));
    }
    private String rewireDigest(String modernJson, edu.usm.ppdk.domain.curriculum.model.aggregate.ActivityVersionAggregate newer,
                                edu.usm.ppdk.domain.curriculum.model.aggregate.ActivityVersionAggregate older) {
        String replaced=modernJson
                .replace("65e9b64f65bcd266f49eebb5bb500347a8c569f9c288c02b4b8e64c597c8b2f9","d73367e2f5fb4088fad1d039a1757b692a0aab51f79c8777688c3c3f278c56a1")
                .replace("\"bytes\":796","\"bytes\":565")
                .replace("24da13df6cf1853ffb18c5d98e64ec0ee277befda5bdd016d6795b9243d394e0","97d8d0e520e5213b2f8d9428527bd4c8ede4c6abade776f0bfcc0786d2a23802")
                .replace("\"bytes\":1172","\"bytes\":656")
                .replace(newer.digest(),older.digest());
        Map<String,Object> body=json.readValue(replaced,Map.class);
        String oldBundleDigest=(String)body.remove("bundleDigest");
        String nextDigest=edu.usm.ppdk.infrastructure.adapter.port.ActivityDefinitionCodec.sha256(
                json.writeValueAsString(new TreeMap<>(body)).getBytes(java.nio.charset.StandardCharsets.UTF_8));
        return replaced.replace(oldBundleDigest,nextDigest);
    }
    private void update(Connection connection,String sql,Object...parameters) throws Exception {
        try(var statement=connection.prepareStatement(sql)){for(int i=0;i<parameters.length;i++)statement.setObject(i+1,parameters[i]);assertEquals(1,statement.executeUpdate());}
    }
    private String preservedAttemptMaterial(DataSource source) throws Exception {
        var result=new StringBuilder();
        for(String table:List.of("attempt","item_result","reward_grant"))result.append(scalar(source,"SELECT md5(coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,'[]')) FROM "+table+" t"));
        return result.toString();
    }

    private void path(boolean upgrade,boolean physicalDatabase) throws Exception {
        try(var c=current.getConnection()) {assertEquals("ppdk_learning_it",c.getCatalog());assertEquals("ppdk_it",c.getMetaData().getUserName());}
        String name="b16_"+(upgrade?"upgrade_":"fresh_")+UUID.randomUUID().toString().replace("-","");assertTrue(name.matches("b16_(fresh|upgrade)_[a-f0-9]{32}"));
        String databaseName=physicalDatabase?name:"ppdk_learning_it",schema=physicalDatabase?"public":name;
        var publicBefore=history(current);String publicDefinition=structure(current,"public");
        try(var c=current.getConnection();var s=c.createStatement()){
            assertTrue(c.getAutoCommit());
            if(physicalDatabase){assertEquals("1",scalar(current,"SELECT CASE WHEN rolcreatedb OR rolsuper THEN 1 ELSE 0 END FROM pg_roles WHERE rolname=current_user"));s.execute("CREATE DATABASE "+name+" WITH OWNER ppdk_it TEMPLATE template0 ENCODING 'UTF8'");}
            else s.execute("CREATE SCHEMA "+schema);
        }
        DataSource isolated=new SchemaSource(databaseName,schema);
        assertEquals("0",scalar(isolated,"SELECT count(*) FROM information_schema.tables WHERE table_schema=current_schema() AND table_type='BASE TABLE'"));
        if(upgrade){
            Object first=flyway(isolated,schema,"1");assertEquals(1,migrate(first));assertEquals(List.of("1"),versions(isolated));assertEquals(Set.of(),tables(isolated));
            try(var c=isolated.getConnection();var s=c.createStatement()){s.execute("CREATE TABLE b16_marker(id integer PRIMARY KEY, value text NOT NULL)");s.execute("INSERT INTO b16_marker VALUES(1,'v1-preserved')");}
        }
        Object migration=flyway(isolated,schema,null);assertEquals(upgrade?9:10,migrate(migration));invoke(migration,"validate",new Class<?>[]{});
        assertEquals(List.of("1","2","3","4","5","6","7","8","9","10"),versions(isolated));assertEquals(business,tables(isolated));assertEquals(publicBefore,history(isolated));
        var assertions=constraints(isolated,schema);
        String before=fingerprint(isolated);assertEquals(0,migrate(migration));invoke(migration,"validate",new Class<?>[]{});assertEquals(before,fingerprint(isolated));
        if(upgrade)assertEquals("v1-preserved",scalar(isolated,"SELECT value FROM b16_marker WHERE id=1"));
        assertEquals(publicBefore,history(current));assertEquals(publicDefinition,structure(current,"public"));
        paths.add(Map.ofEntries(Map.entry("status","passed"),Map.entry("mode",upgrade?"v1-upgrade":"fresh"),Map.entry("isolation",physicalDatabase?"database":"schema"),Map.entry("schema",schema),Map.entry("database",databaseName),Map.entry("role","ppdk_it"),Map.entry("initialUserTables",0),Map.entry("versions",versions(isolated)),Map.entry("history",history(isolated)),Map.entry("businessTables",business.stream().sorted().toList()),Map.entry("assertions",assertions),Map.entry("repeatMigrationsExecuted",0)));
    }

    // Flyway属于可选persistence运行依赖；反射仅使无DB默认编译不强制加入运行依赖，不替代实际迁移。
    private Object flyway(DataSource source,String schema,String target) throws Exception {
        Object c=Class.forName("org.flywaydb.core.Flyway").getMethod("configure").invoke(null);
        c=invoke(c,"dataSource",new Class<?>[]{DataSource.class},source);c=invoke(c,"schemas",new Class<?>[]{String[].class},(Object)new String[]{schema});c=invoke(c,"defaultSchema",new Class<?>[]{String.class},schema);
        c=invoke(c,"locations",new Class<?>[]{String[].class},(Object)new String[]{"classpath:db/migration"});c=invoke(c,"cleanDisabled",new Class<?>[]{boolean.class},true);c=invoke(c,"validateOnMigrate",new Class<?>[]{boolean.class},true);
        if(target!=null)c=invoke(c,"target",new Class<?>[]{String.class},target);
        return invoke(c,"load",new Class<?>[]{});
    }
    private Object invoke(Object target,String method,Class<?>[] types,Object...args) throws Exception {try{return target.getClass().getMethod(method,types).invoke(target,args);}catch(InvocationTargetException e){if(e.getCause() instanceof Exception failure)throw failure;throw e;}}
    private int migrate(Object flyway) throws Exception {Object r=invoke(flyway,"migrate",new Class<?>[]{});return r.getClass().getField("migrationsExecuted").getInt(r);}
    private List<String> versions(DataSource source) throws Exception {return history(source).stream().map(r->r.get("version").toString()).toList();}
    private List<Map<String,Object>> history(DataSource source) throws Exception {
        try(var c=source.getConnection();var s=c.createStatement();var r=s.executeQuery("SELECT version,checksum,success FROM flyway_schema_history WHERE version IS NOT NULL ORDER BY installed_rank")) {
            var out=new ArrayList<Map<String,Object>>();while(r.next()){assertTrue(r.getBoolean(3));out.add(Map.of("version",r.getString(1),"checksum",r.getInt(2),"success",true));}return out;
        }
    }
    private Set<String> tables(DataSource source) throws Exception {
        try(var c=source.getConnection();var s=c.createStatement();var r=s.executeQuery("SELECT table_name FROM information_schema.tables WHERE table_schema=current_schema() AND table_type='BASE TABLE' AND table_name NOT IN ('flyway_schema_history','b16_marker')")){var out=new HashSet<String>();while(r.next())out.add(r.getString(1));return out;}
    }
    private List<String> constraints(DataSource source,String schema) throws Exception {
        try(var c=source.getConnection()) {
            assertEquals(schema,c.getSchema());assertEquals("UTC",scalar(source,"SHOW TIME ZONE"));c.setAutoCommit(false);
            try {
                UUID teacher=UUID.randomUUID(),student=UUID.randomUUID();String time="2026-10-15T01:02:03.456Z";
                try(var s=c.prepareStatement("INSERT INTO teacher(id,username,password_hash,created_at) VALUES(?,?,'migration-test-not-for-auth',CAST(? AS timestamptz))")){s.setObject(1,teacher);s.setString(2,"migration-"+teacher);s.setString(3,time);assertEquals(1,s.executeUpdate());}
                try(var s=c.prepareStatement("INSERT INTO student_profile(id,owner_teacher_id,alias,avatar_key,option_count,sound_enabled,celebration_enabled,reward_kind,version,created_at,updated_at) VALUES(?,?,'Synthetic é😀','AVATAR_1',3,false,false,'STAR',1,CAST(? AS timestamptz),CAST(? AS timestamptz))")){s.setObject(1,student);s.setObject(2,teacher);s.setString(3,time);s.setString(4,time);assertEquals(1,s.executeUpdate());}
                try(var s=c.prepareStatement("SELECT id,alias,extract(epoch from created_at)*1000 FROM student_profile WHERE id=?")){s.setObject(1,student);try(var r=s.executeQuery()){assertTrue(r.next());assertEquals(student,r.getObject(1,UUID.class));assertEquals("Synthetic é😀",r.getString(2));assertEquals(Instant.parse(time).toEpochMilli(),r.getBigDecimal(3).longValueExact());}}
                reject(c,"23514","UPDATE student_profile SET option_count=4 WHERE id='"+student+"'::uuid");
                reject(c,"23503","UPDATE student_profile SET owner_teacher_id='"+UUID.randomUUID()+"'::uuid WHERE id='"+student+"'::uuid");
                reject(c,"23514","UPDATE teacher SET username='UPPER' WHERE id='"+teacher+"'::uuid");
                reject(c,"23505","INSERT INTO teacher(id,username,password_hash,created_at) SELECT id,username,password_hash,created_at FROM teacher WHERE id='"+teacher+"'::uuid");
                String insert="INSERT INTO activity_version(activity_id,version,type,schema_version,locale,title,item_count,definition_json,digest,created_at) VALUES('migration-json',1,'SELECT_ONE',1,'en','Structural fixture',1,CAST(? AS jsonb),?,CAST(? AS timestamptz))";
                try(var s=c.prepareStatement(insert)){s.setString(1,"{\"nested\":{\"text\":\"é\"},\"n\":1}");s.setString(2,"a".repeat(64));s.setString(3,time);assertEquals(1,s.executeUpdate());}
                try(var s=c.createStatement();var r=s.executeQuery("SELECT jsonb_typeof(definition_json),definition_json->'nested'->>'text' FROM activity_version WHERE activity_id='migration-json'")){assertTrue(r.next());assertEquals("object",r.getString(1));assertEquals("é",r.getString(2));}
                reject(c,"23514","UPDATE activity_version SET definition_json='\"double-encoded\"'::jsonb WHERE activity_id='migration-json'");
                reject(c,"23514","UPDATE teacher SET display_name='   ' WHERE id='"+teacher+"'::uuid");
                reject(c,"23514","UPDATE student_profile SET language='fr' WHERE id='"+student+"'::uuid");
                reject(c,"23514","UPDATE activity_version SET catalog_status='DELETED' WHERE activity_id='migration-json'");
                reject(c,"23514","INSERT INTO system_secret(name,secret_hash,updated_at) VALUES('   ','hash',CURRENT_TIMESTAMP)");
                reject(c,"23514","INSERT INTO activity_localization(activity_id,version,locale,title,items_json,resources_json,digest,created_at) VALUES('migration-json',1,'fr','Bad','[]'::jsonb,'[]'::jsonb,'"+"a".repeat(64)+"',CURRENT_TIMESTAMP)");
                reject(c,"23514","INSERT INTO activity_localization(activity_id,version,locale,title,items_json,resources_json,digest,created_at) VALUES('migration-json',1,'ms','Bad','{}'::jsonb,'[]'::jsonb,'"+"a".repeat(64)+"',CURRENT_TIMESTAMP)");
                assertEquals(4,Integer.parseInt(scalar(source,"SELECT count(*) FROM pg_indexes WHERE schemaname=current_schema() AND tablename='attempt'")));
                assertTrue(scalar(source,"SELECT indexdef FROM pg_indexes WHERE schemaname=current_schema() AND indexname='attempt_student_ended_idx'").contains("context_id"));
                assertTrue(scalar(source,"SELECT indexdef FROM pg_indexes WHERE schemaname=current_schema() AND indexname='attempt_context_activity_idx'").contains("INCLUDE"));
                assertTrue(scalar(source,"SELECT indexdef FROM pg_indexes WHERE schemaname=current_schema() AND indexname='one_active_context_per_student'").contains("WHERE"));
                UUID deviceRow=UUID.randomUUID(),rawDevice=UUID.randomUUID(),helpOpen=UUID.randomUUID(),helpResolved=UUID.randomUUID();
                try(var s=c.prepareStatement("INSERT INTO classroom_device(id,owner_teacher_id,device_id,label,status,paired_at,last_seen_at,version) VALUES(?,?,?,'Tablet 1','PAIRED',CAST(? AS timestamptz),CAST(? AS timestamptz),1)")){s.setObject(1,deviceRow);s.setObject(2,teacher);s.setObject(3,rawDevice);s.setString(4,time);s.setString(5,time);assertEquals(1,s.executeUpdate());}
                reject(c,"23514","INSERT INTO classroom_device(id,owner_teacher_id,device_id,label,status,paired_at,last_seen_at,version) VALUES('"+UUID.randomUUID()+"'::uuid,'"+teacher+"'::uuid,'"+UUID.randomUUID()+"'::uuid,'   ','PAIRED',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,1)");
                reject(c,"23505","INSERT INTO classroom_device(id,owner_teacher_id,device_id,label,status,paired_at,last_seen_at,version) VALUES('"+UUID.randomUUID()+"'::uuid,'"+teacher+"'::uuid,'"+rawDevice+"'::uuid,'Tablet 2','PAIRED',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,1)");
                reject(c,"23514","INSERT INTO device_pairing_token(id,owner_teacher_id,token_hash,short_code_hash,created_at,expires_at) VALUES('"+UUID.randomUUID()+"'::uuid,'"+teacher+"'::uuid,'not-hex','"+"b".repeat(64)+"',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP+INTERVAL '10 minutes')");
                reject(c,"23514","INSERT INTO device_live_state(classroom_device_id,owner_teacher_id,screen,state_json,last_interaction_at,updated_at) VALUES('"+deviceRow+"'::uuid,'"+teacher+"'::uuid,'STANDBY','[]'::jsonb,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)");
                reject(c,"23514","INSERT INTO device_live_state(classroom_device_id,owner_teacher_id,screen,state_json,last_interaction_at,updated_at) VALUES('"+deviceRow+"'::uuid,'"+teacher+"'::uuid,'STANDBY',jsonb_build_object('pad',repeat('x',4100)),CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)");
                reject(c,"23503","INSERT INTO device_live_state(classroom_device_id,owner_teacher_id,screen,state_json,last_interaction_at,updated_at) VALUES('"+deviceRow+"'::uuid,'"+UUID.randomUUID()+"'::uuid,'STANDBY','{}'::jsonb,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)");
                try(var s=c.prepareStatement("INSERT INTO device_help_request(id,classroom_device_id,owner_teacher_id,student_id,status,reason,requested_at,resolved_at,student_resumed_at) VALUES(?,?,?,?,'RESOLVED','session_stopped',CAST(? AS timestamptz),CAST(? AS timestamptz),CAST(? AS timestamptz))")){s.setObject(1,helpResolved);s.setObject(2,deviceRow);s.setObject(3,teacher);s.setObject(4,student);s.setString(5,time);s.setString(6,time);s.setString(7,time);assertEquals(1,s.executeUpdate());}
                try(var s=c.prepareStatement("INSERT INTO device_help_request(id,classroom_device_id,owner_teacher_id,student_id,status,reason,requested_at) VALUES(?,?,?,?,'OPEN','learner_button',CAST(? AS timestamptz))")){s.setObject(1,helpOpen);s.setObject(2,deviceRow);s.setObject(3,teacher);s.setObject(4,student);s.setString(5,time);assertEquals(1,s.executeUpdate());}
                reject(c,"23514","UPDATE device_help_request SET reason='unsupported_reason' WHERE id='"+helpOpen+"'::uuid");
                reject(c,"23505","INSERT INTO device_help_request(id,classroom_device_id,owner_teacher_id,student_id,status,reason,requested_at,acknowledged_at) VALUES('"+UUID.randomUUID()+"'::uuid,'"+deviceRow+"'::uuid,'"+teacher+"'::uuid,'"+student+"'::uuid,'ACKNOWLEDGED','learner_button',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)");
                reject(c,"23514","INSERT INTO browser_session(id,credential_hash,mode,csrf_secret,created_at,last_seen_at,expires_at) VALUES('"+UUID.randomUUID()+"'::uuid,'"+"c".repeat(64)+"','KIOSK','"+"d".repeat(43)+"',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP+INTERVAL '12 hours')");
                c.commit();
                return List.of("17exactbusinessTables","V1-V10checksumsMatchPublic","UUIDtypedRoundTrip","UnicodeAlias","UTCmillisecondInstant","23514settings","23503ownerFK","23514username","23505teacherPK","JSONBobjectNestedRoundTrip","23514doubleEncodedJSON","V8constraintsAndFourAttemptIndexes","V9classroomTablesAnd3ModeKioskConstraints","V10helpStudentResumedAtAndSessionStopped","ACTIVEpartialUniqueDefinition","repeatMigrateZeroAndDataFingerprintUnchanged");
            } finally {c.rollback();}
        }
    }
    private void reject(Connection c,String code,String sql) throws Exception {var point=c.setSavepoint();try(var s=c.createStatement()){assertEquals(code,assertThrows(SQLException.class,()->s.executeUpdate(sql)).getSQLState());}finally{c.rollback(point);}}
    private String scalar(DataSource source,String sql) throws Exception {try(var c=source.getConnection();var s=c.createStatement();var r=s.executeQuery(sql)){assertTrue(r.next());return r.getString(1);}}
    private String fingerprint(DataSource source) throws Exception {var out=new StringBuilder();for(String table:business.stream().sorted().toList())out.append(table).append(scalar(source,"SELECT md5(coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text)::text,'[]')) FROM "+table+" t"));return out.toString();}
    private String structure(DataSource source,String schema) throws Exception {return scalar(source,"SELECT md5(jsonb_agg(jsonb_build_object('name',tablename,'index',indexdef) ORDER BY tablename,indexname)::text) FROM pg_indexes WHERE schemaname='"+schema+"'");}
    private static final class SchemaSource implements DataSource {
        private final String databaseName,schema;SchemaSource(String databaseName,String schema){this.databaseName=databaseName;this.schema=schema;}
        public Connection getConnection() throws SQLException {String parent=System.getenv("DB_URL");if(!parent.endsWith("/ppdk_learning_it"))throw new SQLException("Owned IT base URL required");String url=parent.substring(0,parent.lastIndexOf('/')+1)+databaseName;Connection c=DriverManager.getConnection(url,System.getenv("DB_USER"),System.getenv("DB_PASSWORD"));try{if(!databaseName.equals(c.getCatalog()) || !"ppdk_it".equals(c.getMetaData().getUserName()))throw new SQLException("Owned IT identity required");c.setSchema(schema);try(var s=c.createStatement()){s.execute("SET TIME ZONE 'UTC'");}return c;}catch(SQLException e){c.close();throw e;}}
        public Connection getConnection(String user,String password) throws SQLException {throw new SQLFeatureNotSupportedException();}
        public PrintWriter getLogWriter(){return null;}public void setLogWriter(PrintWriter writer){}public void setLoginTimeout(int seconds){}public int getLoginTimeout(){return 0;}public Logger getParentLogger(){return Logger.getLogger("b16-migration");}
        public <T>T unwrap(Class<T> type) throws SQLException {if(type.isInstance(this))return type.cast(this);throw new SQLException("Not a wrapper");}public boolean isWrapperFor(Class<?>type){return type.isInstance(this);}
    }
}
