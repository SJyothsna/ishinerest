package com.istudy.catalogue;

import com.istudy.identity.CurrentStudent;
import java.util.*;
import java.util.regex.Pattern;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/**
 * Content-administrator endpoints that create the catalogue a new subject needs:
 * subject, curriculum, level, course offering, chapters, subtopics (sections) and objectives.
 * Single-resource POSTs are strict (an existing active record is a conflict).
 * Bulk POSTs are idempotent upserts keyed by code and are validated completely before anything is written.
 */
@RestController
@RequestMapping("/api/v1/content/catalogue")
public class CatalogueAdminController {

  private static final Pattern CODE = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._-]{0,119}");
  private static final Set<String> TRACKS = Set.of("FOUNDATION", "ORDINARY", "HIGHER");
  private static final int MAX_CHAPTERS = 200, MAX_TOPICS = 200, MAX_OBJECTIVES = 100, MAX_ITEMS = 200;

  private final JdbcTemplate db;
  private final CurrentStudent current;
  private final PlatformTransactionManager transactions;

  public CatalogueAdminController(JdbcTemplate db, CurrentStudent current, PlatformTransactionManager transactions) {
    this.db = db;
    this.current = current;
    this.transactions = transactions;
  }

  public record Subject(String code, String name) {}

  public record Curriculum(String code, String name, String countryCode) {}

  public record Level(String code, String name, Integer sortOrder) {}

  public record NewOffering(UUID subjectId, UUID curriculumId, UUID levelId, String trackCode, String syllabusVersion) {}

  public record Status(String status) {}

  public record NewChapter(String code, String title, String description, Integer sortOrder) {}

  public record NewSection(String code, String title, Integer sortOrder) {}

  public record NewObjective(String code, String title, Boolean required) {}

  public record Topic(String code, String title, Integer sortOrder, List<NewObjective> objectives) {}

  public record Chapter(String code, String title, String description, Integer sortOrder, List<Topic> topics) {}

  public record Structure(List<Chapter> chapters) {}

  public record ReferenceData(List<Subject> subjects, List<Curriculum> curricula, List<Level> levels) {}

  public record Setup(
    Subject subject,
    Curriculum curriculum,
    Level level,
    String trackCode,
    String syllabusVersion,
    List<Chapter> chapters
  ) {}

  /* ───────────── access + validation helpers ───────────── */

  private void admin() {
    UUID id = current.id();
    if (
      !Boolean.TRUE.equals(
        db.queryForObject("select content_admin from app_users where user_id=?", Boolean.class, id)
      )
    ) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Content administration permission is required");
  }

  private static ResponseStatusException bad(String message) {
    return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
  }

  private static ResponseStatusException conflict(String message) {
    return new ResponseStatusException(HttpStatus.CONFLICT, message);
  }

  private static ResponseStatusException missing(String message) {
    return new ResponseStatusException(HttpStatus.NOT_FOUND, message);
  }

  private static String code(String value, String what) {
    if (value == null || !CODE.matcher(value.trim()).matches()) throw bad(
      what + " code must be 1-120 letters, numbers, dots, hyphens or underscores."
    );
    return value.trim();
  }

  private static String text(String value, String what, int max) {
    if (value == null || value.isBlank()) throw bad(what + " is required.");
    if (value.trim().length() > max) throw bad(what + " must be at most " + max + " characters.");
    return value.trim();
  }

  private static String optionalText(String value, String what, int max) {
    if (value == null || value.isBlank()) return null;
    return text(value, what, max);
  }

  private static Integer order(Integer value) {
    if (value != null && (value < 0 || value > 100000)) throw bad("Order must be between 0 and 100000.");
    return value;
  }

  private static String country(String value) {
    if (value == null || value.isBlank()) return null;
    if (!value.trim().matches("[A-Za-z]{2}")) throw bad("Country code must be two letters, for example IE.");
    return value.trim().toUpperCase(Locale.ROOT);
  }

  private static String track(String value) {
    String track = value == null ? "" : value.trim().toUpperCase(Locale.ROOT);
    if (!TRACKS.contains(track)) throw bad("Track must be FOUNDATION, ORDINARY or HIGHER.");
    return track;
  }

  private static void count(Map<String, Integer> counts, String key) {
    counts.merge(key, 1, Integer::sum);
  }

  private static void collect(List<String> errors, String where, Runnable check) {
    try {
      check.run();
    } catch (ResponseStatusException e) {
      errors.add(where + ": " + e.getReason());
    }
  }

  private static void failIfAny(List<String> errors) {
    if (errors.isEmpty()) return;
    String shown = String.join("; ", errors.subList(0, Math.min(10, errors.size())));
    throw new ResponseStatusException(
      HttpStatus.UNPROCESSABLE_ENTITY,
      errors.size() + " problem(s), nothing was saved. " + shown + (errors.size() > 10 ? "; …" : "")
    );
  }

  /* ───────────── reading ───────────── */

  @GetMapping("/options")
  public Map<String, Object> options() {
    admin();
    return Map.of(
      "subjects",
      db.queryForList("select subject_id as \"subjectId\",code,name,status from subjects order by name"),
      "curricula",
      db.queryForList(
        "select curriculum_id as \"curriculumId\",code,name,country_code as \"countryCode\",status from curricula order by name"
      ),
      "levels",
      db.queryForList(
        "select level_id as \"levelId\",code,name,sort_order as \"sortOrder\" from academic_levels order by sort_order,name"
      )
    );
  }

  /** Every course regardless of status, so drafts can be built before they are published. */
  @GetMapping("/offerings")
  public List<Map<String, Object>> offerings() {
    admin();
    return db.queryForList(
      """
      select o.offering_id as "offeringId",s.subject_id as "subjectId",s.name as "subjectName",
      l.level_id as "levelId",l.name as "levelName",c.curriculum_id as "curriculumId",c.name as "curriculumName",
      c.country_code as "countryCode",o.track_code as "trackCode",o.syllabus_version as "syllabusVersion",
      o.is_starter as "isStarter",o.status as "status",
      (select count(*) from chapters ch where ch.offering_id=o.offering_id and ch.status='ACTIVE') as "chapterCount"
      from subject_offerings o join subjects s on s.subject_id=o.subject_id
      join academic_levels l on l.level_id=o.level_id join curricula c on c.curriculum_id=o.curriculum_id
      order by l.sort_order,s.name,o.track_code,o.syllabus_version
      """
    );
  }

  @GetMapping("/offerings/{id}/chapters")
  public List<Map<String, Object>> chapters(@PathVariable UUID id) {
    admin();
    return db.queryForList(
      "select chapter_id as \"chapterId\",code,title,description,sort_order as \"sortOrder\" from chapters where offering_id=? and status='ACTIVE' order by sort_order,chapter_id",
      id
    );
  }

  @GetMapping("/chapters/{id}/sections")
  public List<Map<String, Object>> sections(@PathVariable UUID id) {
    admin();
    return db.queryForList(
      "select section_id as \"sectionId\",code,title,sort_order as \"sortOrder\" from sections where chapter_id=? and status='ACTIVE' order by sort_order,section_id",
      id
    );
  }

  /* ───────────── single-resource creation ───────────── */

  @PostMapping("/subjects")
  @Transactional
  public Map<String, Object> createSubject(@RequestBody Subject body) {
    admin();
    return subject(body, true);
  }

  @PostMapping("/curricula")
  @Transactional
  public Map<String, Object> createCurriculum(@RequestBody Curriculum body) {
    admin();
    return curriculum(body, true);
  }

  @PostMapping("/levels")
  @Transactional
  public Map<String, Object> createLevel(@RequestBody Level body) {
    admin();
    return level(body, true);
  }

  @PostMapping("/offerings")
  @Transactional
  public Map<String, Object> createOffering(@RequestBody NewOffering body) {
    admin();
    if (body.subjectId() == null || body.curriculumId() == null || body.levelId() == null) throw bad(
      "Choose a subject, curriculum and level."
    );
    return Map.of(
      "offeringId",
      insertOffering(body.subjectId(), body.curriculumId(), body.levelId(), track(body.trackCode()), version(body.syllabusVersion())),
      "status",
      "DRAFT"
    );
  }

  @PutMapping("/offerings/{id}/status")
  @Transactional
  public Map<String, Object> changeStatus(@PathVariable UUID id, @RequestBody Status body) {
    admin();
    String next = body.status() == null ? "" : body.status().trim().toUpperCase(Locale.ROOT);
    var rows = db.queryForList(
      "select o.status,s.status as subject_status,c.status as curriculum_status from subject_offerings o join subjects s on s.subject_id=o.subject_id join curricula c on c.curriculum_id=o.curriculum_id where o.offering_id=? for update",
      id
    );
    if (rows.isEmpty()) throw missing("Course not found");
    String from = rows.get(0).get("status").toString();
    var allowed = Map.of(
      "DRAFT", Set.of("PUBLISHED", "ARCHIVED"),
      "PUBLISHED", Set.of("ARCHIVED"),
      "ARCHIVED", Set.of("DRAFT")
    );
    if (!allowed.getOrDefault(from, Set.of()).contains(next)) throw conflict(
      "A " + from.toLowerCase(Locale.ROOT) + " course can move to: " + String.join(", ", new TreeSet<>(allowed.getOrDefault(from, Set.of()))) + "."
    );
    if (
      next.equals("PUBLISHED") &&
      (!"ACTIVE".equals(rows.get(0).get("subject_status")) || !"ACTIVE".equals(rows.get(0).get("curriculum_status")))
    ) throw conflict("The subject and curriculum must be active before the course is published.");
    db.update("update subject_offerings set status=? where offering_id=?", next, id);
    return Map.of("offeringId", id, "status", next);
  }

  @PostMapping("/offerings/{id}/chapters")
  @Transactional
  public Map<String, Object> createChapter(@PathVariable UUID id, @RequestBody NewChapter body) {
    admin();
    requireOffering(id);
    var counts = new LinkedHashMap<String, Integer>();
    UUID chapter = upsertChapter(
      id, code(body.code(), "Chapter"), text(body.title(), "Chapter title", 300),
      optionalText(body.description(), "Description", 2000), order(body.sortOrder()), true, counts
    );
    return Map.of("chapterId", chapter);
  }

  @PostMapping("/chapters/{id}/sections")
  @Transactional
  public Map<String, Object> createSection(@PathVariable UUID id, @RequestBody NewSection body) {
    admin();
    requireChapter(id);
    var counts = new LinkedHashMap<String, Integer>();
    UUID section = upsertSection(
      id, code(body.code(), "Subtopic"), text(body.title(), "Subtopic title", 300), order(body.sortOrder()), true, counts
    );
    return Map.of("sectionId", section);
  }

  @PostMapping("/sections/{id}/objectives")
  @Transactional
  public Map<String, Object> createObjective(@PathVariable UUID id, @RequestBody NewObjective body) {
    admin();
    requireSection(id);
    var counts = new LinkedHashMap<String, Integer>();
    UUID objective = upsertObjective(
      id, code(body.code(), "Objective"), text(body.title(), "Objective title", 300),
      body.required() == null || body.required(), true, counts
    );
    return Map.of("objectiveId", objective);
  }

  /* ───────────── editing and deleting ───────────── */

  /** Codes are what question banks match on, so only the descriptive fields can change. */
  @PutMapping("/chapters/{id}")
  @Transactional
  public Map<String, Object> updateChapter(@PathVariable UUID id, @RequestBody NewChapter body) {
    admin();
    requireChapter(id);
    db.update(
      "update chapters set title=?,description=?,sort_order=coalesce(?,sort_order) where chapter_id=?",
      text(body.title(), "Chapter title", 300), optionalText(body.description(), "Description", 2000), order(body.sortOrder()), id
    );
    return Map.of("chapterId", id);
  }

  @PutMapping("/sections/{id}")
  @Transactional
  public Map<String, Object> updateSection(@PathVariable UUID id, @RequestBody NewSection body) {
    admin();
    requireSection(id);
    db.update(
      "update sections set title=?,sort_order=coalesce(?,sort_order) where section_id=?",
      text(body.title(), "Subtopic title", 300), order(body.sortOrder()), id
    );
    return Map.of("sectionId", id);
  }

  @PutMapping("/objectives/{id}")
  @Transactional
  public Map<String, Object> updateObjective(@PathVariable UUID id, @RequestBody NewObjective body) {
    admin();
    int changed = db.update(
      "update learning_objectives set title=?,required=? where objective_id=?",
      text(body.title(), "Objective title", 300), body.required() == null || body.required(), id
    );
    if (changed == 0) throw missing("Objective not found");
    return Map.of("objectiveId", id);
  }

  /*
   * Deleting always works. A chapter or subtopic nothing refers to is removed completely. One that questions, notes or
   * learner history refer to is retired instead: it disappears from the catalogue and from students' view, its history is
   * kept, and adding the same code again brings it back. The response says which happened ("retired").
   */
  @DeleteMapping("/chapters/{id}")
  @Transactional
  public Map<String, Object> deleteChapter(
    @PathVariable UUID id,
    @RequestParam(defaultValue = "false") boolean permanent,
    @RequestParam(required = false) String confirm
  ) {
    admin();
    var rows = db.queryForList("select code from chapters where chapter_id=?", id);
    if (rows.isEmpty()) throw missing("Chapter not found");
    if (permanent) {
      confirmCode(rows.get(0).get("code").toString(), confirm);
      return erase(true, id);
    }
    var counts = new LinkedHashMap<String, Integer>();
    boolean removed = attempt(() -> {
      counts.put("objectivesDeleted", db.update(
        "delete from learning_objectives where section_id in (select section_id from sections where chapter_id=?)", id
      ));
      counts.put("sectionsDeleted", db.update("delete from sections where chapter_id=?", id));
      counts.put("chaptersDeleted", db.update("delete from chapters where chapter_id=?", id));
    });
    if (!removed) {
      counts.clear();
      counts.put("sectionsRetired", db.update("update sections set status='INACTIVE' where chapter_id=? and status='ACTIVE'", id));
      counts.put("chaptersRetired", db.update("update chapters set status='INACTIVE' where chapter_id=? and status='ACTIVE'", id));
    }
    return Map.of("retired", !removed, "counts", counts);
  }

  @DeleteMapping("/sections/{id}")
  @Transactional
  public Map<String, Object> deleteSection(
    @PathVariable UUID id,
    @RequestParam(defaultValue = "false") boolean permanent,
    @RequestParam(required = false) String confirm
  ) {
    admin();
    var rows = db.queryForList("select code from sections where section_id=?", id);
    if (rows.isEmpty()) throw missing("Subtopic not found");
    if (permanent) {
      confirmCode(rows.get(0).get("code").toString(), confirm);
      return erase(false, id);
    }
    var counts = new LinkedHashMap<String, Integer>();
    boolean removed = attempt(() -> {
      counts.put("objectivesDeleted", db.update("delete from learning_objectives where section_id=?", id));
      counts.put("sectionsDeleted", db.update("delete from sections where section_id=?", id));
    });
    if (!removed) {
      counts.clear();
      counts.put("sectionsRetired", db.update("update sections set status='INACTIVE' where section_id=? and status='ACTIVE'", id));
    }
    return Map.of("retired", !removed, "counts", counts);
  }

  /** What a permanent erase of a chapter or subtopic would remove or detach, for the confirmation screen. */
  @GetMapping("/chapters/{id}/usage")
  public Map<String, Object> chapterUsage(@PathVariable UUID id) {
    admin();
    requireChapterAnyStatus(id);
    return usage(true, id);
  }

  @GetMapping("/sections/{id}/usage")
  public Map<String, Object> sectionUsage(@PathVariable UUID id) {
    admin();
    if (!Boolean.TRUE.equals(db.queryForObject("select exists(select 1 from sections where section_id=?)", Boolean.class, id)))
      throw missing("Subtopic not found");
    return usage(false, id);
  }

  private static final String CHAPTER_SECTIONS = "select section_id from sections where chapter_id=?";
  private static final String ONE_SECTION = "select section_id from sections where section_id=?";

  private void requireChapterAnyStatus(UUID id) {
    if (!Boolean.TRUE.equals(db.queryForObject("select exists(select 1 from chapters where chapter_id=?)", Boolean.class, id)))
      throw missing("Chapter not found");
  }

  private static void confirmCode(String code, String confirm) {
    if (confirm == null || !confirm.trim().equals(code)) throw bad("To erase permanently, type the code " + code + " to confirm.");
  }

  private int one(String sql, Object... args) {
    Integer n = db.queryForObject(sql, Integer.class, args);
    return n == null ? 0 : n;
  }

  private Map<String, Object> usage(boolean chapter, UUID id) {
    String s = chapter ? CHAPTER_SECTIONS : ONE_SECTION;
    var result = new LinkedHashMap<String, Object>();
    result.put("subtopics", one("select count(*) from sections where section_id in (" + s + ")", id));
    result.put("objectives", one("select count(*) from learning_objectives where section_id in (" + s + ")", id));
    result.put("questions", one("select count(distinct question_id) from question_placements where section_id in (" + s + ")", id));
    result.put("learnerAnswers", one(
      "select count(*) from question_attempts a join session_questions sq on sq.session_question_id=a.session_question_id "
        + "join question_placements p on p.placement_id=sq.placement_id where p.section_id in (" + s + ")",
      id
    ));
    result.put("notes", chapter
      ? one("select count(*) from study_notes where chapter_id=? or section_id in (" + s + ")", id, id)
      : one("select count(*) from study_notes where section_id in (" + s + ")", id));
    return result;
  }

  /*
   * Permanent erase: the chapter or subtopic, its objectives and every link to it are removed, and its questions leave the
   * course. The question records, their revisions and learners' recorded answers are append-only evidence and are never
   * deleted: they stay in the database, simply no longer attached to this part of the course. Notes stay but become
   * unattached. Nothing outside the chosen chapter or subtopic changes.
   */
  private Map<String, Object> erase(boolean chapter, UUID id) {
    String s = chapter ? CHAPTER_SECTIONS : ONE_SECTION;
    var counts = new LinkedHashMap<String, Integer>();
    var before = usage(chapter, id);
    counts.put("questionsRemoved", (Integer) before.get("questions"));
    counts.put("learnerAnswersKept", (Integer) before.get("learnerAnswers"));
    db.update(
      "update session_questions set placement_id=null where placement_id in (select placement_id from question_placements where section_id in (" + s + "))",
      id
    );
    db.update(
      "update session_questions set objective_id=null where objective_id in (select objective_id from learning_objectives where section_id in (" + s + "))",
      id
    );
    db.update("delete from question_placements where section_id in (" + s + ")", id);
    counts.put("objectivesDeleted", db.update("delete from learning_objectives where section_id in (" + s + ")", id));
    for (String table : List.of(
      "document_section_mappings", "video_sections", "exam_syllabus_sections", "past_paper_question_sections",
      "practice_session_sections", "student_section_stats"
    )) db.update("delete from " + table + " where section_id in (" + s + ")", id);
    db.update("update study_notes set section_id=null where section_id in (" + s + ")", id);
    db.update("update sections set parent_section_id=null where parent_section_id in (" + s + ")", id);
    counts.put("sectionsDeleted", db.update("delete from sections where section_id in (" + s + ")", id));
    if (chapter) {
      for (String sql : List.of(
        "delete from past_paper_question_chapters where chapter_id=?",
        "delete from student_chapter_stats where chapter_id=?",
        "update study_notes set chapter_id=null where chapter_id=?",
        "update practice_sessions set chapter_id=null where chapter_id=?",
        "update student_subjects set last_chapter_id=null where last_chapter_id=?",
        "update content_jobs set chapter_id=null where chapter_id=?"
      )) db.update(sql, id);
      counts.put("chaptersDeleted", db.update("delete from chapters where chapter_id=?", id));
    }
    return Map.of("retired", false, "permanent", true, "counts", counts);
  }

  /** Questions mapped to the objective stay but become unmapped. Refused only if learner sessions recorded the objective. */
  @DeleteMapping("/objectives/{id}")
  @Transactional
  public Map<String, Object> deleteObjective(@PathVariable UUID id) {
    admin();
    if (!Boolean.TRUE.equals(db.queryForObject("select exists(select 1 from learning_objectives where objective_id=?)", Boolean.class, id)))
      throw missing("Objective not found");
    var counts = new LinkedHashMap<String, Integer>();
    boolean removed = attempt(() -> {
      counts.put("questionsUnmapped", db.update("update question_placements set objective_id=null,family_code=null where objective_id=?", id));
      counts.put("objectivesDeleted", db.update("delete from learning_objectives where objective_id=?", id));
    });
    if (!removed) throw conflict("Learner practice sessions recorded this objective, so it cannot be deleted. Edit it instead.");
    return Map.of("retired", false, "counts", counts);
  }

  /** Runs the deletes in a savepoint so a foreign-key refusal undoes only them and the request can carry on. */
  private boolean attempt(Runnable deletes) {
    var nested = new TransactionTemplate(transactions);
    nested.setPropagationBehavior(TransactionDefinition.PROPAGATION_NESTED);
    try {
      nested.executeWithoutResult(status -> deletes.run());
      return true;
    } catch (DataIntegrityViolationException e) {
      return false;
    }
  }

  /* ───────────── bulk creation ───────────── */

  /** Subjects, curricula and levels in one request. Existing codes are reused. */
  @PostMapping("/reference-data")
  @Transactional
  public Map<String, Object> referenceData(@RequestBody ReferenceData body) {
    admin();
    var errors = new ArrayList<String>();
    int total = size(body.subjects()) + size(body.curricula()) + size(body.levels());
    if (total == 0) throw bad("Include at least one subject, curriculum or level.");
    if (total > MAX_ITEMS) throw bad("Include at most " + MAX_ITEMS + " items per request.");
    var seen = new HashSet<String>();
    for (var s : orEmpty(body.subjects())) collect(errors, "Subject " + (s == null ? "?" : s.code()), () -> checkSubject(s, seen));
    for (var c : orEmpty(body.curricula())) collect(errors, "Curriculum " + (c == null ? "?" : c.code()), () -> checkCurriculum(c, seen));
    for (var l : orEmpty(body.levels())) collect(errors, "Level " + (l == null ? "?" : l.code()), () -> checkLevel(l, seen));
    failIfAny(errors);
    var result = new LinkedHashMap<String, Object>();
    result.put("subjects", orEmpty(body.subjects()).stream().map(s -> subject(s, false)).toList());
    result.put("curricula", orEmpty(body.curricula()).stream().map(c -> curriculum(c, false)).toList());
    result.put("levels", orEmpty(body.levels()).stream().map(l -> level(l, false)).toList());
    return result;
  }

  /** Chapters, subtopics and objectives of an existing course. Existing codes are updated, new ones added. */
  @PostMapping("/offerings/{id}/structure")
  @Transactional
  public Map<String, Object> structure(@PathVariable UUID id, @RequestBody Structure body) {
    admin();
    requireOffering(id);
    var errors = new ArrayList<String>();
    validateChapters(body.chapters(), errors);
    failIfAny(errors);
    var counts = new LinkedHashMap<String, Integer>();
    applyChapters(id, body.chapters(), counts);
    return Map.of("offeringId", id, "counts", counts);
  }

  /** Everything a new subject needs in one request: reference data, a draft course and its structure. */
  @PostMapping("/courses")
  @Transactional
  public Map<String, Object> setup(@RequestBody Setup body) {
    admin();
    var errors = new ArrayList<String>();
    collect(errors, "Subject", () -> checkSubject(body.subject(), new HashSet<>()));
    collect(errors, "Curriculum", () -> checkCurriculum(body.curriculum(), new HashSet<>()));
    collect(errors, "Level", () -> checkLevel(body.level(), new HashSet<>()));
    collect(errors, "Course", () -> {
      track(body.trackCode());
      version(body.syllabusVersion());
    });
    if (body.chapters() != null && !body.chapters().isEmpty()) validateChapters(body.chapters(), errors);
    failIfAny(errors);
    var subject = subject(body.subject(), false);
    var curriculum = curriculum(body.curriculum(), false);
    var level = level(body.level(), false);
    UUID offering = insertOffering(
      (UUID) subject.get("subjectId"), (UUID) curriculum.get("curriculumId"), (UUID) level.get("levelId"),
      track(body.trackCode()), version(body.syllabusVersion())
    );
    var counts = new LinkedHashMap<String, Integer>();
    if (body.chapters() != null) applyChapters(offering, body.chapters(), counts);
    return Map.of(
      "offeringId", offering, "status", "DRAFT", "subject", subject, "curriculum", curriculum, "level", level, "counts", counts
    );
  }

  /* ───────────── validation of bulk payloads ───────────── */

  private static <T> List<T> orEmpty(List<T> list) {
    return list == null ? List.of() : list;
  }

  private static int size(List<?> list) {
    return list == null ? 0 : list.size();
  }

  private void checkSubject(Subject s, Set<String> seen) {
    if (s == null) throw bad("Missing entry.");
    if (!seen.add("subject:" + code(s.code(), "Subject").toLowerCase(Locale.ROOT))) throw bad("Code is repeated in this request.");
    text(s.name(), "Subject name", 300);
  }

  private void checkCurriculum(Curriculum c, Set<String> seen) {
    if (c == null) throw bad("Missing entry.");
    if (!seen.add("curriculum:" + code(c.code(), "Curriculum").toLowerCase(Locale.ROOT))) throw bad("Code is repeated in this request.");
    text(c.name(), "Curriculum name", 300);
    country(c.countryCode());
  }

  private void checkLevel(Level l, Set<String> seen) {
    if (l == null) throw bad("Missing entry.");
    if (!seen.add("level:" + code(l.code(), "Level").toLowerCase(Locale.ROOT))) throw bad("Code is repeated in this request.");
    text(l.name(), "Level name", 300);
    order(l.sortOrder());
  }

  private void validateChapters(List<Chapter> chapters, List<String> errors) {
    if (chapters == null || chapters.isEmpty()) {
      errors.add("Include at least one chapter.");
      return;
    }
    if (chapters.size() > MAX_CHAPTERS) errors.add("Include at most " + MAX_CHAPTERS + " chapters per request.");
    var chapterCodes = new HashSet<String>();
    for (var chapter : chapters) {
      if (chapter == null) {
        errors.add("A chapter entry is empty.");
        continue;
      }
      String at = "Chapter " + chapter.code();
      collect(errors, at, () -> {
        if (!chapterCodes.add(code(chapter.code(), "Chapter").toLowerCase(Locale.ROOT))) throw bad("Chapter code is repeated.");
        text(chapter.title(), "Chapter title", 300);
        optionalText(chapter.description(), "Description", 2000);
        order(chapter.sortOrder());
      });
      var topics = orEmpty(chapter.topics());
      if (topics.size() > MAX_TOPICS) errors.add(at + ": include at most " + MAX_TOPICS + " subtopics.");
      var topicCodes = new HashSet<String>();
      for (var topic : topics) {
        if (topic == null) {
          errors.add(at + ": a subtopic entry is empty.");
          continue;
        }
        String topicAt = at + " / " + topic.code();
        collect(errors, topicAt, () -> {
          if (!topicCodes.add(code(topic.code(), "Subtopic").toLowerCase(Locale.ROOT))) throw bad("Subtopic code is repeated.");
          text(topic.title(), "Subtopic title", 300);
          order(topic.sortOrder());
        });
        var objectives = orEmpty(topic.objectives());
        if (objectives.size() > MAX_OBJECTIVES) errors.add(topicAt + ": include at most " + MAX_OBJECTIVES + " objectives.");
        var objectiveCodes = new HashSet<String>();
        for (var objective : objectives) {
          if (objective == null) {
            errors.add(topicAt + ": an objective entry is empty.");
            continue;
          }
          collect(errors, topicAt + " / " + objective.code(), () -> {
            if (!objectiveCodes.add(code(objective.code(), "Objective").toLowerCase(Locale.ROOT))) throw bad("Objective code is repeated.");
            text(objective.title(), "Objective title", 300);
          });
        }
      }
    }
  }

  private void applyChapters(UUID offering, List<Chapter> chapters, Map<String, Integer> counts) {
    for (var chapter : chapters) {
      UUID chapterId = upsertChapter(
        offering, code(chapter.code(), "Chapter"), text(chapter.title(), "Chapter title", 300),
        optionalText(chapter.description(), "Description", 2000), order(chapter.sortOrder()), false, counts
      );
      for (var topic : orEmpty(chapter.topics())) {
        UUID sectionId = upsertSection(
          chapterId, code(topic.code(), "Subtopic"), text(topic.title(), "Subtopic title", 300), order(topic.sortOrder()), false, counts
        );
        for (var objective : orEmpty(topic.objectives())) upsertObjective(
          sectionId, code(objective.code(), "Objective"), text(objective.title(), "Objective title", 300),
          objective.required() == null || objective.required(), false, counts
        );
      }
    }
  }

  /* ───────────── writes ───────────── */

  private static String version(String value) {
    return text(value, "Syllabus version", 50);
  }

  private void requireOffering(UUID id) {
    if (!Boolean.TRUE.equals(db.queryForObject("select exists(select 1 from subject_offerings where offering_id=?)", Boolean.class, id)))
      throw missing("Course not found");
  }

  private void requireChapter(UUID id) {
    if (!Boolean.TRUE.equals(db.queryForObject("select exists(select 1 from chapters where chapter_id=? and status='ACTIVE')", Boolean.class, id)))
      throw missing("Chapter not found");
  }

  private void requireSection(UUID id) {
    if (!Boolean.TRUE.equals(db.queryForObject("select exists(select 1 from sections where section_id=? and status='ACTIVE')", Boolean.class, id)))
      throw missing("Subtopic not found");
  }

  private Map<String, Object> subject(Subject s, boolean strict) {
    String code = code(s.code(), "Subject"), name = text(s.name(), "Subject name", 300);
    var rows = db.queryForList("select subject_id,status from subjects where lower(code)=lower(?)", code);
    if (rows.isEmpty()) {
      UUID id = UUID.randomUUID();
      db.update("insert into subjects(subject_id,code,name) values(?,?,?)", id, code, name);
      return Map.of("subjectId", id, "code", code, "created", true);
    }
    return reused(rows.get(0), "subject_id", "subjectId", "subjects", "subject_id", code, strict, "Subject");
  }

  private Map<String, Object> curriculum(Curriculum c, boolean strict) {
    String code = code(c.code(), "Curriculum"), name = text(c.name(), "Curriculum name", 300);
    String country = country(c.countryCode());
    var rows = db.queryForList("select curriculum_id,status from curricula where lower(code)=lower(?)", code);
    if (rows.isEmpty()) {
      UUID id = UUID.randomUUID();
      db.update("insert into curricula(curriculum_id,code,name,country_code) values(?,?,?,?)", id, code, name, country);
      return Map.of("curriculumId", id, "code", code, "created", true);
    }
    return reused(rows.get(0), "curriculum_id", "curriculumId", "curricula", "curriculum_id", code, strict, "Curriculum");
  }

  /** An existing active record is a conflict for single creation and is reused by bulk; an inactive one is reactivated. */
  private Map<String, Object> reused(
    Map<String, Object> row, String column, String key, String table, String idColumn, String code, boolean strict, String what
  ) {
    UUID id = (UUID) row.get(column);
    boolean active = "ACTIVE".equals(row.get("status"));
    if (active && strict) throw conflict(what + " code " + code + " already exists.");
    if (!active) db.update("update " + table + " set status='ACTIVE' where " + idColumn + "=?", id);
    return Map.of(key, id, "code", code, "created", false, "reactivated", !active);
  }

  private Map<String, Object> level(Level l, boolean strict) {
    String code = code(l.code(), "Level"), name = text(l.name(), "Level name", 300);
    var rows = db.queryForList("select level_id from academic_levels where lower(code)=lower(?)", code);
    if (!rows.isEmpty()) {
      if (strict) throw conflict("Level code " + code + " already exists.");
      return Map.of("levelId", rows.get(0).get("level_id"), "code", code, "created", false);
    }
    UUID id = UUID.randomUUID();
    int sort = l.sortOrder() != null
      ? order(l.sortOrder())
      : db.queryForObject("select coalesce(max(sort_order),-1)+1 from academic_levels", Integer.class);
    db.update("insert into academic_levels(level_id,code,name,sort_order) values(?,?,?,?)", id, code, name, sort);
    return Map.of("levelId", id, "code", code, "created", true);
  }

  private UUID insertOffering(UUID subject, UUID curriculum, UUID level, String track, String version) {
    var subjectRow = db.queryForList("select status from subjects where subject_id=?", subject);
    if (subjectRow.isEmpty()) throw bad("Choose an existing subject.");
    if (!"ACTIVE".equals(subjectRow.get(0).get("status"))) throw bad("The subject is inactive.");
    var curriculumRow = db.queryForList("select status from curricula where curriculum_id=?", curriculum);
    if (curriculumRow.isEmpty()) throw bad("Choose an existing curriculum.");
    if (!"ACTIVE".equals(curriculumRow.get(0).get("status"))) throw bad("The curriculum is inactive.");
    if (!Boolean.TRUE.equals(db.queryForObject("select exists(select 1 from academic_levels where level_id=?)", Boolean.class, level)))
      throw bad("Choose an existing level.");
    if (
      Boolean.TRUE.equals(
        db.queryForObject(
          "select exists(select 1 from subject_offerings where curriculum_id=? and level_id=? and subject_id=? and track_code=? and syllabus_version=?)",
          Boolean.class, curriculum, level, subject, track, version
        )
      )
    ) throw conflict("A course with this subject, curriculum, level, track and syllabus version already exists.");
    UUID id = UUID.randomUUID();
    db.update(
      "insert into subject_offerings(offering_id,curriculum_id,level_id,subject_id,track_code,syllabus_version,status) values(?,?,?,?,?,?,'DRAFT')",
      id, curriculum, level, subject, track, version
    );
    return id;
  }

  private UUID upsertChapter(
    UUID offering, String code, String title, String description, Integer sort, boolean strict, Map<String, Integer> counts
  ) {
    var rows = db.queryForList("select chapter_id,status from chapters where offering_id=? and code=?", offering, code);
    if (rows.isEmpty()) {
      UUID id = UUID.randomUUID();
      db.update(
        "insert into chapters(chapter_id,offering_id,code,title,description,sort_order) values(?,?,?,?,?,?)",
        id, offering, code, title, description,
        sort != null ? sort : db.queryForObject("select coalesce(max(sort_order),-1)+1 from chapters where offering_id=?", Integer.class, offering)
      );
      count(counts, "chaptersCreated");
      return id;
    }
    if (strict && "ACTIVE".equals(rows.get(0).get("status"))) throw conflict("Chapter " + code + " already exists in this course.");
    UUID id = (UUID) rows.get(0).get("chapter_id");
    db.update(
      "update chapters set title=?,description=coalesce(?,description),sort_order=coalesce(?,sort_order),status='ACTIVE' where chapter_id=?",
      title, description, sort, id
    );
    count(counts, "chaptersUpdated");
    return id;
  }

  private UUID upsertSection(UUID chapter, String code, String title, Integer sort, boolean strict, Map<String, Integer> counts) {
    var rows = db.queryForList("select section_id,status from sections where chapter_id=? and code=?", chapter, code);
    if (rows.isEmpty()) {
      UUID id = UUID.randomUUID();
      db.update(
        "insert into sections(section_id,chapter_id,code,title,sort_order) values(?,?,?,?,?)",
        id, chapter, code, title,
        sort != null ? sort : db.queryForObject("select coalesce(max(sort_order),-1)+1 from sections where chapter_id=?", Integer.class, chapter)
      );
      count(counts, "sectionsCreated");
      return id;
    }
    if (strict && "ACTIVE".equals(rows.get(0).get("status"))) throw conflict("Subtopic " + code + " already exists in this chapter.");
    UUID id = (UUID) rows.get(0).get("section_id");
    db.update(
      "update sections set title=?,sort_order=coalesce(?,sort_order),status='ACTIVE' where section_id=?",
      title, sort, id
    );
    count(counts, "sectionsUpdated");
    return id;
  }

  private UUID upsertObjective(
    UUID section, String code, String title, boolean required, boolean strict, Map<String, Integer> counts
  ) {
    var rows = db.queryForList("select objective_id from learning_objectives where section_id=? and code=?", section, code);
    if (rows.isEmpty()) {
      UUID id = UUID.randomUUID();
      db.update(
        "insert into learning_objectives(objective_id,section_id,code,title,required) values(?,?,?,?,?)",
        id, section, code, title, required
      );
      count(counts, "objectivesCreated");
      return id;
    }
    if (strict) throw conflict("Objective " + code + " already exists in this subtopic.");
    UUID id = (UUID) rows.get(0).get("objective_id");
    db.update("update learning_objectives set title=?,required=? where objective_id=?", title, required, id);
    count(counts, "objectivesUpdated");
    return id;
  }
}
