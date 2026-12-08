package com.istudy;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.istudy.identity.LocalAuthService;
import java.util.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

@AutoConfigureMockMvc
@SpringBootTest(
  classes = StudyApplication.class,
  properties = {
    "spring.datasource.url=${test.database.url:jdbc:h2:mem:learning;MODE=PostgreSQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1}",
    "spring.datasource.username=${test.database.user:sa}",
    "spring.datasource.password=${test.database.password:${ISTUDY_DB_PASSWORD:}}",
    "spring.flyway.locations=${test.migration.locations:classpath:db/h2}",
    "spring.jpa.hibernate.ddl-auto=none",
  }
)
class CatalogueAdminIntegrationTest {

  static final String BASE = "/api/v1/content/catalogue";

  @Autowired
  JdbcTemplate db;

  @Autowired
  LocalAuthService auth;

  @Autowired
  ObjectMapper json;

  @Autowired
  MockMvc mvc;

  String adminToken, studentToken, tag;
  UUID adminStudent;

  @BeforeEach
  void fixture() {
    tag = UUID.randomUUID().toString().substring(0, 8).toUpperCase();
    var admin = auth.signup("Admin", tag + "-admin@example.test", "test-password", "STUDENT");
    adminStudent = (UUID) admin.get("studentId");
    db.update("update app_users set content_admin=true where user_id=?", admin.get("studentId"));
    adminToken = admin.get("token").toString();
    studentToken = auth.signup("Student", tag + "-student@example.test", "test-password", "STUDENT").get("token").toString();
  }

  MockHttpServletRequestBuilder as(String token, MockHttpServletRequestBuilder request, Object body) throws Exception {
    request.header("Authorization", "Bearer " + token);
    return body == null ? request : request.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsString(body));
  }

  JsonNode call(MockHttpServletRequestBuilder request, Object body, int expected) throws Exception {
    var response = mvc.perform(as(adminToken, request, body)).andExpect(status().is(expected)).andReturn().getResponse();
    return response.getContentAsString().isBlank() ? null : json.readTree(response.getContentAsString());
  }

  Map<String, Object> course(List<Object> chapters) {
    var body = new LinkedHashMap<String, Object>();
    body.put("subject", Map.of("code", "SUB-" + tag, "name", "Subject " + tag));
    body.put("curriculum", Map.of("code", "CUR-" + tag, "name", "Curriculum " + tag, "countryCode", "ie"));
    body.put("level", Map.of("code", "LVL-" + tag, "name", "Level " + tag, "sortOrder", 5));
    body.put("trackCode", "FOUNDATION");
    body.put("syllabusVersion", "2025");
    if (chapters != null) body.put("chapters", chapters);
    return body;
  }

  Map<String, Object> chapter(String code, Object... topics) {
    return Map.of("code", code, "title", "Chapter " + code, "topics", List.of(topics));
  }

  Map<String, Object> topic(String code, Object... objectives) {
    return Map.of("code", code, "title", "Topic " + code, "objectives", List.of(objectives));
  }

  Map<String, Object> objective(String code) {
    return Map.of("code", code, "title", "Objective " + code, "required", true);
  }

  int count(String sql, Object... args) {
    return db.queryForObject(sql, Integer.class, args);
  }

  @Test
  void nonAdminsAreForbidden() throws Exception {
    mvc.perform(as(studentToken, get(BASE + "/offerings"), null)).andExpect(status().isForbidden());
    mvc.perform(as(studentToken, post(BASE + "/courses"), course(null))).andExpect(status().isForbidden());
    assertEquals(0, count("select count(*) from subjects where code=?", "SUB-" + tag));
  }

  @Test
  void singleCreatesBuildADraftCourseAndRejectDuplicates() throws Exception {
    UUID subject = UUID.fromString(call(post(BASE + "/subjects"), Map.of("code", "S-" + tag, "name", "Physics"), 200).get("subjectId").asText());
    UUID curriculum = UUID.fromString(call(post(BASE + "/curricula"), Map.of("code", "C-" + tag, "name", "IB", "countryCode", "ie"), 200).get("curriculumId").asText());
    UUID level = UUID.fromString(call(post(BASE + "/levels"), Map.of("code", "L-" + tag, "name", "Year 10", "sortOrder", 10), 200).get("levelId").asText());
    call(post(BASE + "/subjects"), Map.of("code", "S-" + tag, "name", "Physics"), 409);

    var created = call(post(BASE + "/offerings"), Map.of("subjectId", subject, "curriculumId", curriculum, "levelId", level, "trackCode", "HIGHER", "syllabusVersion", "2025"), 200);
    UUID offering = UUID.fromString(created.get("offeringId").asText());
    assertEquals("DRAFT", created.get("status").asText());
    assertEquals("DRAFT", db.queryForObject("select status from subject_offerings where offering_id=?", String.class, offering));
    call(post(BASE + "/offerings"), Map.of("subjectId", subject, "curriculumId", curriculum, "levelId", level, "trackCode", "HIGHER", "syllabusVersion", "2025"), 409);
    // STANDARD is not a track for new courses, and a track is required.
    call(post(BASE + "/offerings"), Map.of("subjectId", subject, "curriculumId", curriculum, "levelId", level, "trackCode", "STANDARD", "syllabusVersion", "2025"), 400);
    call(post(BASE + "/offerings"), Map.of("subjectId", subject, "curriculumId", curriculum, "levelId", level, "syllabusVersion", "2025"), 400);

    UUID chapter = UUID.fromString(call(post(BASE + "/offerings/" + offering + "/chapters"), Map.of("code", "CH-1", "title", "Motion"), 200).get("chapterId").asText());
    call(post(BASE + "/offerings/" + offering + "/chapters"), Map.of("code", "CH-1", "title", "Motion"), 409);
    UUID section = UUID.fromString(call(post(BASE + "/chapters/" + chapter + "/sections"), Map.of("code", "T-1", "title", "Speed"), 200).get("sectionId").asText());
    call(post(BASE + "/sections/" + section + "/objectives"), Map.of("code", "O-1", "title", "Calculate speed"), 200);
    call(post(BASE + "/sections/" + section + "/objectives"), Map.of("code", "O-1", "title", "Calculate speed"), 409);
    call(post(BASE + "/offerings/" + offering + "/chapters"), Map.of("code", "bad code!", "title", "x"), 400);

    assertEquals(1, call(get(BASE + "/offerings/" + offering + "/chapters"), null, 200).size());
    assertEquals(1, call(get(BASE + "/chapters/" + chapter + "/sections"), null, 200).size());
    assertEquals(1, count("select count(*) from learning_objectives where section_id=? and required=true", section));
  }

  @Test
  void statusFollowsTheDraftPublishArchiveWorkflow() throws Exception {
    UUID offering = UUID.fromString(call(post(BASE + "/courses"), course(null), 200).get("offeringId").asText());
    String url = BASE + "/offerings/" + offering + "/status";
    call(put(url), Map.of("status", "DRAFT"), 409);
    call(put(url), Map.of("status", "PUBLISHED"), 200);
    call(put(url), Map.of("status", "DRAFT"), 409);
    call(put(url), Map.of("status", "ARCHIVED"), 200);
    call(put(url), Map.of("status", "DRAFT"), 200);
    call(put(BASE + "/offerings/" + UUID.randomUUID() + "/status"), Map.of("status", "PUBLISHED"), 404);

    db.update("update subjects set status='INACTIVE' where code=?", "SUB-" + tag);
    call(put(url), Map.of("status", "PUBLISHED"), 409);
  }

  @Test
  void draftCoursesAreHiddenFromTheCatalogueUntilPublished() throws Exception {
    UUID offering = UUID.fromString(call(post(BASE + "/courses"), course(null), 200).get("offeringId").asText());
    var all = call(get(BASE + "/offerings"), null, 200);
    boolean listed = false;
    for (var row : all) if (row.get("offeringId").asText().equals(offering.toString())) listed = "DRAFT".equals(row.get("status").asText());
    assertTrue(listed);
    var publicList = mvc.perform(get("/api/v1/catalogue/offerings")).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
    assertFalse(publicList.contains(offering.toString()));
    call(put(BASE + "/offerings/" + offering + "/status"), Map.of("status", "PUBLISHED"), 200);
    publicList = mvc.perform(get("/api/v1/catalogue/offerings")).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
    assertTrue(publicList.contains(offering.toString()));
  }

  @Test
  void fullCourseSetupCreatesReferenceDataAndStructure() throws Exception {
    var result = call(
      post(BASE + "/courses"),
      course(List.of(chapter("CH-1", topic("T-1", objective("O-1"), objective("O-2")), topic("T-2")), chapter("CH-2"))),
      200
    );
    assertEquals("DRAFT", result.get("status").asText());
    assertEquals(2, result.get("counts").get("chaptersCreated").asInt());
    assertEquals(2, result.get("counts").get("sectionsCreated").asInt());
    assertEquals(2, result.get("counts").get("objectivesCreated").asInt());
    UUID offering = UUID.fromString(result.get("offeringId").asText());
    assertEquals(2, count("select count(*) from chapters where offering_id=?", offering));
    assertEquals("IE", db.queryForObject("select country_code from curricula where code=?", String.class, "CUR-" + tag));

    // A second course for the same reference data reuses it instead of failing.
    var again = course(null);
    again.put("syllabusVersion", "2026");
    var second = call(post(BASE + "/courses"), again, 200);
    assertFalse(second.get("subject").get("created").asBoolean());
    assertEquals(1, count("select count(*) from subjects where code=?", "SUB-" + tag));
    // The same course twice is a conflict.
    call(post(BASE + "/courses"), again, 409);
  }

  @Test
  void invalidCourseSetupSavesNothing() throws Exception {
    var body = course(List.of(chapter("CH-1", topic("T-1", objective("O-1"))), Map.of("code", "bad code!", "title", "")));
    var error = call(post(BASE + "/courses"), body, 422);
    assertTrue(error.get("message").asText().contains("nothing was saved"));
    assertEquals(0, count("select count(*) from subjects where code=?", "SUB-" + tag));
  }

  @Test
  void structureUpsertIsIdempotentAndAllOrNothing() throws Exception {
    UUID offering = UUID.fromString(call(post(BASE + "/courses"), course(null), 200).get("offeringId").asText());
    String url = BASE + "/offerings/" + offering + "/structure";
    var structure = Map.of("chapters", List.of(chapter("CH-1", topic("T-1", objective("O-1")))));

    var first = call(post(url), structure, 200).get("counts");
    assertEquals(1, first.get("chaptersCreated").asInt());
    assertEquals(1, first.get("sectionsCreated").asInt());
    assertEquals(1, first.get("objectivesCreated").asInt());

    var second = call(post(url), structure, 200).get("counts");
    assertNull(second.get("chaptersCreated"));
    assertEquals(1, second.get("chaptersUpdated").asInt());
    assertEquals(1, count("select count(*) from chapters where offering_id=?", offering));

    var withBadRow = Map.of("chapters", List.of(chapter("CH-2", topic("T-9")), chapter("CH-1", topic("T-1", Map.of("code", "O-3", "title", " ")))));
    call(post(url), withBadRow, 422);
    assertEquals(1, count("select count(*) from chapters where offering_id=?", offering));
    call(post(BASE + "/offerings/" + UUID.randomUUID() + "/structure"), structure, 404);
  }

  @Test
  void referenceDataIsUpserted() throws Exception {
    var body = Map.of(
      "subjects", List.of(Map.of("code", "SUB-" + tag, "name", "Biology")),
      "curricula", List.of(Map.of("code", "CUR-" + tag, "name", "Junior Cycle", "countryCode", "IE")),
      "levels", List.of(Map.of("code", "LVL-" + tag, "name", "First Year", "sortOrder", 1))
    );
    var first = call(post(BASE + "/reference-data"), body, 200);
    assertTrue(first.get("subjects").get(0).get("created").asBoolean());
    var second = call(post(BASE + "/reference-data"), body, 200);
    assertFalse(second.get("subjects").get(0).get("created").asBoolean());
    assertEquals(1, count("select count(*) from academic_levels where code=?", "LVL-" + tag));
    call(post(BASE + "/reference-data"), Map.of("subjects", List.of(Map.of("code", "bad code!", "name", "x"))), 422);
    call(post(BASE + "/reference-data"), Map.of(), 400);
  }

  @Test
  void chaptersSubtopicsAndObjectivesCanBeEdited() throws Exception {
    var created = call(post(BASE + "/courses"), course(List.of(chapter("CH-1", topic("T-1", objective("O-1"))))), 200);
    UUID offering = UUID.fromString(created.get("offeringId").asText());
    UUID chapter = db.queryForObject("select chapter_id from chapters where offering_id=?", UUID.class, offering);
    UUID section = db.queryForObject("select section_id from sections where chapter_id=?", UUID.class, chapter);
    UUID objective = db.queryForObject("select objective_id from learning_objectives where section_id=?", UUID.class, section);

    call(put(BASE + "/chapters/" + chapter), Map.of("code", "IGNORED", "title", "Renamed", "description", "Intro", "sortOrder", 7), 200);
    assertEquals("Renamed", db.queryForObject("select title from chapters where chapter_id=?", String.class, chapter));
    assertEquals("CH-1", db.queryForObject("select code from chapters where chapter_id=?", String.class, chapter));
    assertEquals(7, count("select sort_order from chapters where chapter_id=?", chapter));
    call(put(BASE + "/chapters/" + chapter), Map.of("title", " "), 400);

    call(put(BASE + "/sections/" + section), Map.of("title", "Renamed topic"), 200);
    assertEquals("Renamed topic", db.queryForObject("select title from sections where section_id=?", String.class, section));
    call(put(BASE + "/objectives/" + objective), Map.of("title", "Renamed objective", "required", false), 200);
    assertEquals(0, count("select count(*) from learning_objectives where objective_id=? and required=true", objective));
    call(put(BASE + "/objectives/" + UUID.randomUUID()), Map.of("title", "x"), 404);
    call(put(BASE + "/sections/" + UUID.randomUUID()), Map.of("title", "x"), 404);
  }

  @Test
  void unusedStructureCanBeDeletedAndUsedStructureIsProtected() throws Exception {
    var created = call(post(BASE + "/courses"), course(List.of(
      chapter("CH-1", topic("T-1", objective("O-1"), objective("O-2")), topic("T-2")),
      chapter("CH-2", topic("T-3"))
    )), 200);
    UUID offering = UUID.fromString(created.get("offeringId").asText());
    UUID ch1 = db.queryForObject("select chapter_id from chapters where offering_id=? and code='CH-1'", UUID.class, offering);
    UUID ch2 = db.queryForObject("select chapter_id from chapters where offering_id=? and code='CH-2'", UUID.class, offering);
    UUID t1 = db.queryForObject("select section_id from sections where chapter_id=? and code='T-1'", UUID.class, ch1);
    UUID o1 = db.queryForObject("select objective_id from learning_objectives where section_id=? and code='O-1'", UUID.class, t1);

    call(delete(BASE + "/objectives/" + o1), null, 200);
    assertEquals(1, count("select count(*) from learning_objectives where section_id=?", t1));
    call(delete(BASE + "/objectives/" + o1), null, 404);
    // A note refers to subtopic T-1, so it is retired instead of removed and nothing is half-deleted.
    db.update(
      "insert into study_notes(note_id,offering_id,chapter_id,section_id,note_type,title) values(?,?,?,?,'GENERAL','Note')",
      UUID.randomUUID(), offering, ch1, t1
    );
    var retiredSection = call(delete(BASE + "/sections/" + t1), null, 200);
    assertTrue(retiredSection.get("retired").asBoolean());
    assertEquals("INACTIVE", db.queryForObject("select status from sections where section_id=?", String.class, t1));
    assertEquals(1, count("select count(*) from learning_objectives where section_id=?", t1));
    assertEquals(0, call(get(BASE + "/chapters/" + ch1 + "/sections"), null, 200).findValues("sectionId").stream().filter(n -> n.asText().equals(t1.toString())).count());

    var retiredChapter = call(delete(BASE + "/chapters/" + ch1), null, 200);
    assertTrue(retiredChapter.get("retired").asBoolean());
    assertEquals("INACTIVE", db.queryForObject("select status from chapters where chapter_id=?", String.class, ch1));
    assertEquals(0, call(get(BASE + "/offerings/" + offering + "/chapters"), null, 200).findValues("chapterId").stream().filter(n -> n.asText().equals(ch1.toString())).count());

    // Adding the same code again brings the retired chapter back.
    call(post(BASE + "/offerings/" + offering + "/chapters"), Map.of("code", "CH-1", "title", "Back again"), 200);
    assertEquals("ACTIVE", db.queryForObject("select status from chapters where chapter_id=?", String.class, ch1));


    var removedChapter = call(delete(BASE + "/chapters/" + ch2), null, 200);
    assertFalse(removedChapter.get("retired").asBoolean());
    var deleted = removedChapter.get("counts");
    assertEquals(1, deleted.get("chaptersDeleted").asInt());
    assertEquals(1, deleted.get("sectionsDeleted").asInt());
    assertEquals(0, count("select count(*) from chapters where chapter_id=?", ch2));
    call(delete(BASE + "/chapters/" + ch2), null, 404);
    mvc.perform(as(studentToken, delete(BASE + "/chapters/" + ch1), null)).andExpect(status().isForbidden());
  }

  @Test
  void permanentEraseNeedsTheCodeAndKeepsQuestionsAndLearnerAnswers() throws Exception {
    var created = call(post(BASE + "/courses"), course(List.of(chapter("CH-1", topic("T-1", objective("O-1"))), chapter("CH-2", topic("T-2")))), 200);
    UUID offering = UUID.fromString(created.get("offeringId").asText());
    UUID ch1 = db.queryForObject("select chapter_id from chapters where offering_id=? and code='CH-1'", UUID.class, offering);
    UUID t1 = db.queryForObject("select section_id from sections where chapter_id=?", UUID.class, ch1);
    UUID o1 = db.queryForObject("select objective_id from learning_objectives where section_id=?", UUID.class, t1);

    UUID question = UUID.randomUUID(), revision = UUID.randomUUID(), placement = UUID.randomUUID();
    UUID session = UUID.randomUUID(), sessionQuestion = UUID.randomUUID();
    db.update("insert into questions(question_id,question_text,difficulty_level) values(?,?,'FOUNDATION')", question, "What is speed?");
    db.update("insert into question_revisions(revision_id,question_id,revision_number,content_snapshot) values(?,?,1,'{}')", revision, question);
    db.update("insert into question_placements(placement_id,question_id,section_id,objective_id,family_code) values(?,?,?,?,'F1')", placement, question, t1, o1);
    db.update(
      "insert into practice_sessions(session_id,student_id,offering_id,session_kind,scope_type,requested_count) values(?,?,?,'PRACTICE','SUBJECT_ALL',1)",
      session, adminStudent, offering
    );
    db.update(
      "insert into session_questions(session_question_id,session_id,question_id,revision_id,placement_id,question_position,objective_id) values(?,?,?,?,?,1,?)",
      sessionQuestion, session, question, revision, placement, o1
    );
    db.update(
      "insert into question_attempts(attempt_id,session_question_id,student_id,response_payload,is_correct) values(?,?,?,'\"A\"',true)",
      UUID.randomUUID(), sessionQuestion, adminStudent
    );
    db.update(
      "insert into study_notes(note_id,offering_id,chapter_id,section_id,note_type,title) values(?,?,?,?,'GENERAL','Note')",
      UUID.randomUUID(), offering, ch1, t1
    );

    var usage = call(get(BASE + "/chapters/" + ch1 + "/usage"), null, 200);
    assertEquals(1, usage.get("questions").asInt());
    assertEquals(1, usage.get("learnerAnswers").asInt());
    assertEquals(1, usage.get("notes").asInt());

    // The code must be typed exactly.
    call(delete(BASE + "/chapters/" + ch1 + "?permanent=true"), null, 400);
    call(delete(BASE + "/chapters/" + ch1 + "?permanent=true&confirm=wrong"), null, 400);
    assertEquals(1, count("select count(*) from chapters where chapter_id=?", ch1));

    var result = call(delete(BASE + "/chapters/" + ch1 + "?permanent=true&confirm=CH-1"), null, 200);
    assertTrue(result.get("permanent").asBoolean());
    assertEquals(1, result.get("counts").get("questionsRemoved").asInt());
    assertEquals(1, result.get("counts").get("learnerAnswersKept").asInt());
    assertEquals(0, count("select count(*) from chapters where chapter_id=?", ch1));
    assertEquals(0, count("select count(*) from sections where section_id=?", t1));
    assertEquals(0, count("select count(*) from learning_objectives where objective_id=?", o1));
    assertEquals(0, count("select count(*) from question_placements where placement_id=?", placement));
    // Questions, revisions and learner answers are kept, detached from the removed chapter.
    assertEquals(1, count("select count(*) from questions where question_id=?", question));
    assertEquals(1, count("select count(*) from question_revisions where question_id=?", question));
    assertEquals(1, count("select count(*) from question_attempts where session_question_id=?", sessionQuestion));
    assertEquals(1, count("select count(*) from session_questions where session_question_id=? and placement_id is null and objective_id is null", sessionQuestion));
    assertEquals(1, count("select count(*) from study_notes where offering_id=? and chapter_id is null and section_id is null", offering));
    assertEquals(1, count("select count(*) from chapters where offering_id=?", offering));

    // One subtopic can be erased on its own, again only with its code.
    UUID t2 = db.queryForObject("select s.section_id from sections s join chapters c on c.chapter_id=s.chapter_id where c.offering_id=?", UUID.class, offering);
    call(delete(BASE + "/sections/" + t2 + "?permanent=true&confirm=nope"), null, 400);
    call(delete(BASE + "/sections/" + t2 + "?permanent=true&confirm=T-2"), null, 200);
    assertEquals(0, count("select count(*) from sections where section_id=?", t2));
    mvc.perform(as(studentToken, delete(BASE + "/sections/" + t2 + "?permanent=true&confirm=T-2"), null)).andExpect(status().isForbidden());
  }
}
