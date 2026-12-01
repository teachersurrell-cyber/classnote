import { initializeApp } from "firebase/app";
import {
  createUserWithEmailAndPassword,
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
} from "firebase/auth";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  getFirestore,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
} from "firebase/firestore";
import { translate } from "./i18n.js";

const sampleReport = {
  student: "Aiden",
  teacher: "Russell",
  className: "Grade 2",
  topic: "MATTER — Closer Look G2",
  period: "Week 4 · March 2026",
  date: "2026-03-01",
  strength: "Shows a real strength in answering vocabulary-related questions and often shares thoughtful ideas in class.",
  improvement: "Keep practising phonics sounds (“ai,” “br” and “th”) and use them confidently in new words.",
  summary: "We explored the topic of matter and how materials can change. There was a good understanding of the ideas covered so far.",
  nextLesson: "We’ll continue from page 299 of Closer Look G2, then move on to Lesson 3, which focuses on solids.",
  scores: { behaviour: 4, attendance: 5, effort: 3, participation: 3, understanding: 3 },
  template: "visual",
};

const scoreLabels = ["behaviour", "attendance", "effort", "participation", "understanding"];
const ratingGuide = [
  ["1–5", "atRisk"],
  ["6–9", "needsWork"],
  ["10–14", "average"],
  ["15–20", "good"],
  ["21–25", "excellent"],
];
const preview = document.querySelector("#report-preview");
const pageCount = document.querySelector("#page-count");
const editor = document.querySelector(".editor");
const languageSelect = document.querySelector("#language-select");
const studentPicker = document.querySelector("#student-picker");
const rosterStatus = document.querySelector("#roster-status");
const saveStudentButton = document.querySelector("#save-student-button");
const deleteStudentButton = document.querySelector("#delete-student-button");
const authDialog = document.querySelector("#auth-dialog");
const authForm = document.querySelector("#auth-form");
const authMessage = document.querySelector("#auth-message");
const authSubmit = document.querySelector("#auth-submit");
const authModeToggle = document.querySelector("#auth-mode-toggle");

const firebaseConfig = {
  ...globalThis.CLASSNOTE_FIREBASE_CONFIG,
};
const firebasePlaceholders = new Set([
  "your-firebase-web-api-key",
  "your-project-id.firebaseapp.com",
  "your-project-id",
  "your-firebase-web-app-id",
]);
const firebaseConfigured = Object.values(firebaseConfig).every((value) => (
  value && !firebasePlaceholders.has(value)
));
const firebaseApp = firebaseConfigured ? initializeApp(firebaseConfig) : null;
const auth = firebaseApp ? getAuth(firebaseApp) : null;
const db = firebaseApp ? getFirestore(firebaseApp) : null;

let language = readLanguage();
let activeUser = null;
let sessionInitialized = false;
let reportInitialized = false;
let students = [];
let selectedStudentId = "";
let rosterMessageKey = "rosterConfig";
let rosterError = "";
let authMode = "signin";
let saveStatusKey = "savedDevice";

function t(key) {
  return translate(key, language);
}

function readLanguage() {
  try {
    const savedLanguage = localStorage.getItem("classnote-language");
    return ["en", "zh", "bi"].includes(savedLanguage) ? savedLanguage : "en";
  } catch (error) {
    console.error("Unable to read language preference:", error);
    return "en";
  }
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[char]);
}

function currentReport() {
  const saved = {};
  editor.querySelectorAll("[data-field]").forEach((input) => {
    saved[input.dataset.field] = input.value;
  });
  const scores = {};
  editor.querySelectorAll("[data-score]").forEach((select) => {
    scores[select.dataset.score] = Number(select.value);
  });
  return {
    ...saved,
    scores,
    template: editor.querySelector('input[name="template"]:checked').value,
  };
}

function setReportInEditor(report) {
  Object.entries(report).forEach(([key, value]) => {
    const field = editor.querySelector(`[data-field="${key}"]`);
    if (field && typeof value === "string") field.value = value;
    if (key === "scores" && value && typeof value === "object") {
      Object.entries(value).forEach(([scoreKey, score]) => {
        const select = editor.querySelector(`[data-score="${scoreKey}"]`);
        if (select && Number.isInteger(score) && score >= 1 && score <= 5) select.value = String(score);
      });
    }
    if (key === "template" && (value === "visual" || value === "minimal")) {
      const radio = editor.querySelector(`input[name="template"][value="${value}"]`);
      if (radio) radio.checked = true;
    }
  });
}

function savedReportKey() {
  return `classnote-report:${activeUser?.uid ?? "guest"}`;
}

function loadSavedReport() {
  setReportInEditor(sampleReport);
  try {
    const saved = JSON.parse(localStorage.getItem(savedReportKey()) || "null");
    if (saved && typeof saved === "object") setReportInEditor(saved);
  } catch (error) {
    console.error("Unable to read saved report:", error);
  }
}

function totalScore(report) {
  return Object.values(report.scores).reduce((sum, score) => sum + score, 0);
}

function ratingKey(score) {
  if (score <= 5) return "atRisk";
  if (score <= 9) return "needsWork";
  if (score <= 14) return "average";
  if (score <= 20) return "good";
  return "excellent";
}

function scoreColor(score) {
  if (score === 1) return "red";
  if (score === 2) return "orange";
  if (score === 3) return "yellow";
  if (score === 5) return "green";
  return "";
}

function formattedDate(value) {
  if (!value) return "—";
  const date = new Date(`${value}T12:00:00`);
  return new Intl.DateTimeFormat(language === "zh" ? "zh-CN" : "en", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(date);
}

function learningStoryHeading(student) {
  if (language === "zh") return `${student}${translate("learningStory", "zh")}`;
  if (language === "bi") return `${student}’s learning story · ${student}${translate("learningStory", "zh")}`;
  return `${student}’s learning story`;
}

function learningUpdateHeading(student) {
  if (language === "zh") return `${student} · ${t("learningUpdate")}`;
  return `${t("learningUpdate")} — ${student}`;
}

function footer(report, page) {
  return `<footer class="report-footer"><span>CLASSNOTE · ${escapeHtml(t("generated"))} ${escapeHtml(formattedDate(report.date))}</span><strong>${escapeHtml(report.student || t("studentName"))} &nbsp;·&nbsp; ${page} / 2</strong></footer>`;
}

function scoreCards(report) {
  return scoreLabels.map((key) => `
    <div class="score-item">
      <div class="score-ring ${scoreColor(report.scores[key])}">${report.scores[key]}<span class="score-denominator">/5</span></div>
      <div class="score-label">${escapeHtml(t(key))}</div>
    </div>`).join("");
}

function visualReport(report) {
  const total = totalScore(report);
  return `
    <article class="report-page visual-page">
      <header class="visual-hero">
        <div class="report-kicker">✳ &nbsp; ${escapeHtml(t("learningTogether"))}</div>
        <h2>${escapeHtml(t("reportTitle"))}</h2>
        <p class="period">${escapeHtml(report.period || t("livePreview"))}<br /><span class="topic-subtitle">${escapeHtml(t("topic"))}: ${escapeHtml(report.topic || "—")}</span></p>
      </header>
      <section class="student-band">
        <div class="avatar">${escapeHtml((report.student || "S").trim().charAt(0).toUpperCase() || "S")}</div>
        <div class="student-details"><h3>${escapeHtml(report.student || t("studentName"))}</h3><p>${escapeHtml(t("teacher"))}: ${escapeHtml(report.teacher || "—")}<br />${escapeHtml(report.className || "")}</p><div class="rating-pill">${escapeHtml(t(ratingKey(total)))}</div></div>
        <div class="total-score"><strong>${total}</strong><span>${escapeHtml(t("totalScore"))}</span></div>
      </section>
      <section class="report-section">
        <h3 class="report-section-title">${escapeHtml(t("weeklyAssessment"))}</h3>
        <div class="score-grid">${scoreCards(report)}</div>
      </section>
      <blockquote class="quote-card"><span class="quote-mark">“</span>${escapeHtml(report.strength || t("wentWell"))}</blockquote>
      <section class="guide-section">
        <h3 class="report-section-title">ⓘ &nbsp; ${escapeHtml(t("ratingGuide"))}</h3>
        <div class="rating-guide">${ratingGuide.map(([range, key]) => `<div class="guide-item"><div class="guide-color"></div><strong>${range}</strong><span>${escapeHtml(t(key))}</span></div>`).join("")}</div>
      </section>
      ${footer(report, 1)}
    </article>
    <article class="report-page">
      <div class="page-two-heading">
        <div class="report-kicker">${escapeHtml(t("closerLook"))}</div>
        <h2>${escapeHtml(learningStoryHeading(report.student || t("studentName")))}</h2>
        <p>${escapeHtml(report.period || "")} &nbsp;·&nbsp; ${escapeHtml(report.topic || report.className || "")}</p>
      </div>
      <section class="narrative-block"><h3>${escapeHtml(t("lessonSummary"))}</h3><p>${escapeHtml(report.summary || "")}</p></section>
      <section class="narrative-block"><h3>${escapeHtml(t("whatsGoingWell"))}</h3><p>${escapeHtml(report.strength || "")}</p></section>
      <section class="narrative-block"><h3>${escapeHtml(t("focusNext"))}</h3><p>${escapeHtml(report.improvement || "")}</p></section>
      <div class="next-card"><h3>${escapeHtml(t("lookingAhead"))}</h3><p>${escapeHtml(report.nextLesson || "")}</p></div>
      ${footer(report, 2)}
    </article>`;
}

function minimalReport(report) {
  const total = totalScore(report);
  return `
    <article class="report-page minimal-page">
      <div class="minimal-top"><span class="report-kicker">${escapeHtml(t("classnoteReport"))}</span><span class="period">${escapeHtml(report.period || "")}</span></div>
      <h2 class="minimal-title">${escapeHtml(learningUpdateHeading(report.student || t("studentName")))}</h2>
      <p class="minimal-topic">${escapeHtml(t("topic"))}: ${escapeHtml(report.topic || "—")}</p>
      <div class="minimal-student-row"><div><strong>${escapeHtml(report.student || t("studentName"))}</strong><span>${escapeHtml(t("teacher"))}: ${escapeHtml(report.teacher || "—")} &nbsp;·&nbsp; ${escapeHtml(report.className || "")}</span></div><div class="minimal-score">${total}<small>${escapeHtml(t("totalOutOf"))}</small></div></div>
      <div class="minimal-scores">${scoreLabels.map((key) => `<div class="minimal-score-item"><strong>${report.scores[key]} / 5</strong><span>${escapeHtml(t(key))}</span></div>`).join("")}</div>
      <div class="minimal-copy">
        <h3>${escapeHtml(t("lessonSummary"))}</h3><p>${escapeHtml(report.summary || "")}</p>
        <h3>${escapeHtml(t("whatsGoingWell"))}</h3><p>${escapeHtml(report.strength || "")}</p>
        <h3>${escapeHtml(t("nextStep"))}</h3><p>${escapeHtml(report.improvement || "")}</p>
      </div>
      <div class="rating-label">${escapeHtml(t(ratingKey(total)))} · ${total}/25</div>
      ${footer(report, 1)}
    </article>
    <article class="report-page minimal-page">
      <div class="minimal-top"><span class="report-kicker">${escapeHtml(t("classnoteNextSteps"))}</span><span class="period">${escapeHtml(report.period || "")}</span></div>
      <h2 class="minimal-title">${escapeHtml(t("lookingAhead"))}</h2>
      <p class="minimal-topic">${escapeHtml(report.student || t("studentName"))} · ${escapeHtml(report.topic || report.className || "")}</p>
      <div class="mini-summary">${escapeHtml(report.summary || "")}</div>
      <div class="next-card"><h3>${escapeHtml(t("nextLesson"))}</h3><p>${escapeHtml(report.nextLesson || "")}</p></div>
      <div class="narrative-block" style="margin-top:32px"><h3>${escapeHtml(t("teacher"))}</h3><p>${escapeHtml(report.teacher || "—")}</p></div>
      <div class="narrative-block"><h3>${escapeHtml(t("generatedOn"))}</h3><p>${escapeHtml(formattedDate(report.date))}</p></div>
      ${footer(report, 2)}
    </article>`;
}

function saveReport(report) {
  if (!reportInitialized || (firebaseConfigured && !sessionInitialized)) return;
  try {
    localStorage.setItem(savedReportKey(), JSON.stringify(report));
    saveStatusKey = "savedDevice";
  } catch (error) {
    saveStatusKey = "saveFailed";
    console.error("Unable to save report to local storage:", error);
  }
  document.querySelector("#save-status-text").textContent = t(saveStatusKey);
}

function render() {
  const report = currentReport();
  preview.innerHTML = report.template === "minimal" ? minimalReport(report) : visualReport(report);
  pageCount.textContent = `${preview.querySelectorAll(".report-page").length} ${t("pages")}`;
  document.querySelectorAll("[data-template-option]").forEach((option) => {
    option.classList.toggle("selected", option.dataset.templateOption === report.template);
  });
  saveReport(report);
}

function updateAuthLabels() {
  document.querySelector("#account-button").textContent = activeUser ? t("signOut") : t("signIn");
  document.querySelector("#account-email").textContent = activeUser?.email || "";
  document.querySelector("#account-email").hidden = !activeUser?.email;
  document.querySelector("#auth-title").textContent = t(authMode === "signup" ? "signupTitle" : "accountTitle");
  document.querySelector(".dialog-subheading").textContent = t(authMode === "signup" ? "signupSubheading" : "accountSubheading");
  authSubmit.textContent = t(authMode === "signup" ? "submitSignUp" : "submitSignIn");
  authModeToggle.textContent = t(authMode === "signup" ? "switchToSignIn" : "switchToSignUp");
  authForm.hidden = !firebaseConfigured;
  document.querySelector("#auth-config-message").hidden = firebaseConfigured;
}

function setRosterStatus(key, errorMessage = "") {
  rosterMessageKey = key;
  rosterError = errorMessage;
  rosterStatus.textContent = rosterError || t(rosterMessageKey);
}

function renderStudentOptions() {
  const currentValue = selectedStudentId;
  studentPicker.replaceChildren();
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = t("selectStudent");
  studentPicker.append(placeholder);

  students.forEach((student) => {
    const option = document.createElement("option");
    option.value = student.id;
    option.textContent = student.className ? `${student.name} · ${student.className}` : student.name;
    studentPicker.append(option);
  });

  studentPicker.value = currentValue;
  updateRosterControls();
}

function updateRosterControls() {
  const signedIn = Boolean(firebaseConfigured && activeUser);
  const selected = students.some((student) => student.id === selectedStudentId);
  studentPicker.disabled = !signedIn || students.length === 0;
  saveStudentButton.disabled = !signedIn;
  deleteStudentButton.disabled = !signedIn || !selected;
  saveStudentButton.textContent = t(selected ? "saveStudent" : "addStudent");
}

function updateTranslations() {
  document.documentElement.lang = language === "zh" ? "zh-CN" : "en";
  document.title = t("documentTitle");
  languageSelect.value = language;
  document.querySelectorAll("[data-i18n]").forEach((element) => {
    element.textContent = t(element.dataset.i18n);
  });
  document.querySelectorAll("[data-i18n-aria]").forEach((element) => {
    element.setAttribute("aria-label", t(element.dataset.i18nAria));
  });
  updateAuthLabels();
  renderStudentOptions();
  if (rosterError) rosterStatus.textContent = rosterError;
  else rosterStatus.textContent = t(rosterMessageKey);
  document.querySelector("#save-status-text").textContent = t(saveStatusKey);
  render();
}

async function loadStudents() {
  if (!db || !activeUser) {
    students = [];
    selectedStudentId = "";
    setRosterStatus(firebaseConfigured ? "rosterSignedOut" : "rosterConfig");
    renderStudentOptions();
    return false;
  }

  setRosterStatus("rosterLoading");
  try {
    const roster = collection(db, "users", activeUser.uid, "students");
    const result = await getDocs(query(roster, orderBy("name", "asc")));
    students = result.docs.map((studentDoc) => ({
      id: studentDoc.id,
      ...studentDoc.data(),
    }));
    if (!students.some((student) => student.id === selectedStudentId)) selectedStudentId = "";
    renderStudentOptions();
    setRosterStatus(students.length ? "studentListHint" : "rosterEmpty");
    return true;
  } catch (error) {
    students = [];
    selectedStudentId = "";
    renderStudentOptions();
    setRosterStatus("", error.message || String(error));
    console.error("Unable to load the Firebase student list:", error);
    return false;
  }
}

async function applySession(session) {
  const firstSessionCheck = !sessionInitialized;
  const nextUser = session ?? null;
  const previousId = activeUser?.uid ?? null;
  const nextId = nextUser?.uid ?? null;
  activeUser = nextUser;
  sessionInitialized = true;
  updateAuthLabels();

  if (firstSessionCheck || previousId !== nextId) {
    selectedStudentId = "";
    loadSavedReport();
    reportInitialized = true;
    render();
    await loadStudents();
  }
}

async function saveStudent() {
  if (!db || !activeUser) {
    setRosterStatus("authRequired");
    return;
  }
  const name = editor.querySelector('[data-field="student"]').value.trim();
  if (!name) {
    setRosterStatus("studentRequired");
    return;
  }

  const studentData = {
    name,
    className: editor.querySelector('[data-field="className"]').value.trim(),
  };

  const updating = Boolean(selectedStudentId);
  saveStudentButton.disabled = true;
  try {
    if (updating) {
      await updateDoc(
        doc(db, "users", activeUser.uid, "students", selectedStudentId),
        { ...studentData, updatedAt: serverTimestamp() },
      );
    } else {
      const newStudent = await addDoc(
        collection(db, "users", activeUser.uid, "students"),
        { ...studentData, createdAt: serverTimestamp(), updatedAt: serverTimestamp() },
      );
      selectedStudentId = newStudent.id;
    }
    if (!await loadStudents()) return;
    studentPicker.value = selectedStudentId;
    setRosterStatus(updating ? "studentUpdated" : "studentSaved");
  } catch (error) {
    setRosterStatus("", error.message || String(error));
    console.error("Unable to save the Firebase student:", error);
  } finally {
    updateRosterControls();
  }
}

async function deleteStudent() {
  if (!db || !activeUser || !selectedStudentId) return;
  if (!window.confirm(t("confirmDelete"))) return;

  try {
    await deleteDoc(doc(db, "users", activeUser.uid, "students", selectedStudentId));
    students = students.filter((student) => student.id !== selectedStudentId);
    selectedStudentId = "";
    renderStudentOptions();
    setRosterStatus("studentDeleted");
  } catch (error) {
    setRosterStatus("", error.message || String(error));
    console.error("Unable to delete the Firebase student:", error);
  }
}

function openAuthDialog() {
  authMessage.textContent = "";
  authMode = "signin";
  updateAuthLabels();
  authDialog.showModal();
}

async function handleAuthSubmit(event) {
  event.preventDefault();
  if (!auth) return;
  const formData = new FormData(authForm);
  const email = String(formData.get("email") || "").trim();
  const password = String(formData.get("password") || "");
  authSubmit.disabled = true;
  authMessage.textContent = "";

  try {
    if (authMode === "signup") await createUserWithEmailAndPassword(auth, email, password);
    else await signInWithEmailAndPassword(auth, email, password);
    authForm.reset();
    authDialog.close();
  } catch (error) {
    authMessage.textContent = error.message || String(error);
    console.error("Firebase authentication failed:", error);
  } finally {
    authSubmit.disabled = false;
  }
}

function initialize() {
  updateTranslations();
  updateAuthLabels();
  setRosterStatus(firebaseConfigured ? "rosterSignedOut" : "rosterConfig");
  updateRosterControls();

  if (!firebaseConfigured) {
    sessionInitialized = true;
    loadSavedReport();
    reportInitialized = true;
    render();
    return;
  }

  onAuthStateChanged(auth, (user) => {
    void applySession(user).catch((error) => {
      setRosterStatus("", error.message || String(error));
      console.error("Unable to apply the Firebase account:", error);
    });
  });
}

languageSelect.addEventListener("change", () => {
  language = languageSelect.value;
  try {
    localStorage.setItem("classnote-language", language);
  } catch (error) {
    console.error("Unable to save language preference:", error);
  }
  updateTranslations();
});

editor.addEventListener("input", render);
editor.addEventListener("change", render);
document.querySelector("#print-button").addEventListener("click", () => window.print());
document.querySelector("#reset-button").addEventListener("click", () => {
  selectedStudentId = "";
  studentPicker.value = "";
  updateRosterControls();
  setReportInEditor(sampleReport);
  render();
});
document.querySelector("#account-button").addEventListener("click", async () => {
  if (!activeUser) {
    openAuthDialog();
    return;
  }
  try {
    await signOut(auth);
  } catch (error) {
    setRosterStatus("", error.message);
    console.error("Unable to sign out:", error);
  }
});
document.querySelector("#auth-close").addEventListener("click", () => authDialog.close());
authModeToggle.addEventListener("click", () => {
  authMode = authMode === "signin" ? "signup" : "signin";
  authMessage.textContent = "";
  authForm.elements.password.autocomplete = authMode === "signup" ? "new-password" : "current-password";
  updateAuthLabels();
});
authForm.addEventListener("submit", handleAuthSubmit);
document.querySelector("#save-student-button").addEventListener("click", () => void saveStudent());
document.querySelector("#delete-student-button").addEventListener("click", () => void deleteStudent());
studentPicker.addEventListener("change", () => {
  selectedStudentId = studentPicker.value;
  const selectedStudent = students.find((student) => student.id === selectedStudentId);
  if (selectedStudent) {
    editor.querySelector('[data-field="student"]').value = selectedStudent.name;
    editor.querySelector('[data-field="className"]').value = selectedStudent.className || "";
    render();
  }
  updateRosterControls();
});

initialize();
