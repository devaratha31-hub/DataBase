// GENERATED from MobileApplication/src/lib/college-portal - do not edit. Re-run: npm run sync-portal
var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// ../MobileApplication/src/lib/college-portal/viit.ts
var viit_exports = {};
__export(viit_exports, {
  CAMPUS: () => CAMPUS,
  fetchAttendance: () => fetchAttendance,
  fetchProfile: () => fetchProfile,
  fetchRegister: () => fetchRegister,
  fetchTimetable: () => fetchTimetable,
  verifyCredentials: () => verifyCredentials
});
import { parse as parse2 } from "node-html-parser";

// ../MobileApplication/src/lib/college-portal/shared.ts
import axios from "axios";
import CryptoJS from "crypto-js";
import { parse } from "node-html-parser";
var AES_KEY = "8701661282118308";
var AES_IV = "8701661282118308";
var ORIGIN = "https://webprosindia.com";
var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36";
var PROFILE_ASHX_FALLBACK = "StudentProfile,App_Web_studentprofile.aspx.a2a1b31c.ashx";
function encryptPassword(plaintext) {
  const encrypted = CryptoJS.AES.encrypt(CryptoJS.enc.Utf8.parse(plaintext), CryptoJS.enc.Utf8.parse(AES_KEY), {
    iv: CryptoJS.enc.Utf8.parse(AES_IV),
    mode: CryptoJS.mode.CBC,
    padding: CryptoJS.pad.Pkcs7
  });
  return encrypted.ciphertext.toString(CryptoJS.enc.Base64);
}
function webBase(portalSlug) {
  return `${ORIGIN}/${portalSlug}`;
}
function splitSetCookie(header) {
  return header.split(/,(?=\s*[^;=]+=)/);
}
function ingestCookies(jar, headers) {
  const raw = headers["set-cookie"] ?? headers["Set-Cookie"];
  const listed = Array.isArray(raw) ? raw : raw ? splitSetCookie(String(raw)) : [];
  for (const part of listed) {
    const nv = String(part).split(";")[0];
    const eq = nv.indexOf("=");
    if (eq > 0) jar[nv.slice(0, eq).trim()] = nv.slice(eq + 1).trim();
  }
}
async function req(jar, url, init = {}) {
  const headers = { "User-Agent": UA };
  const extra = init.headers;
  if (extra) Object.assign(headers, extra);
  const cookie = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ");
  if (cookie) headers.Cookie = cookie;
  const isNode = typeof XMLHttpRequest === "undefined";
  const res = await axios.request({
    url,
    method: init.method ?? "GET",
    adapter: isNode ? "http" : "xhr",
    ...isNode && {
      beforeRedirect: (options, details) => {
        ingestCookies(jar, details.headers);
        const c = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join("; ");
        if (c) options.headers = { ...options.headers, Cookie: c };
      }
    },
    headers,
    data: init.body == null ? void 0 : String(init.body),
    timeout: 6e4,
    withCredentials: true,
    maxRedirects: 5,
    validateStatus: () => true,
    responseType: "text",
    transformResponse: [(data) => data]
  });
  ingestCookies(jar, res.headers);
  const text = String(res.data ?? "");
  return {
    status: res.status,
    ok: res.status >= 200 && res.status < 300,
    text: async () => text
  };
}
function inputValue(root, name) {
  const value = root.querySelector(`input[name="${name}"]`)?.getAttribute("value");
  if (value == null) throw new Error(`missing ${name}`);
  return value;
}
function cellText(el) {
  return el.text.replace(/\u00a0/g, "").trim();
}
function rowCells(row) {
  return Array.from(row.querySelectorAll("td, th")).map(cellText);
}
function tableRows(table) {
  if (!table) return [];
  const rows = [];
  for (const row of table.querySelectorAll("tr")) {
    const cells = rowCells(row);
    if (cells.length) rows.push(cells);
  }
  return rows;
}
var sessionJars = {};
function getSessionJar(portalSlug, studentId) {
  const key = `${portalSlug}:${studentId.trim().toUpperCase()}`;
  if (!sessionJars[key]) {
    sessionJars[key] = {};
  }
  return sessionJars[key];
}
function clearSession(portalSlug, studentId) {
  if (portalSlug && studentId) {
    delete sessionJars[`${portalSlug}:${studentId.trim().toUpperCase()}`];
  } else {
    for (const key of Object.keys(sessionJars)) {
      delete sessionJars[key];
    }
  }
}
function extractPortalError(html) {
  const soup = parse(html);
  for (const span of soup.querySelectorAll("span")) {
    const id = span.getAttribute("id") || "";
    const cls = span.getAttribute("class") || "";
    if (/lbl.*(err|msg)/i.test(id) || /error/i.test(cls)) {
      const text = cellText(span);
      if (text) return text;
    }
  }
  const alertMatch = html.match(/alert\((['"])(.*?)\1\)/);
  if (alertMatch && alertMatch[2]) {
    return alertMatch[2].trim();
  }
  return null;
}
async function portalLogout(jar, base) {
  try {
    const masterRes = await req(jar, `${base}/StudentMaster.aspx`);
    const masterSoup = parse(await masterRes.text());
    const mVs = masterSoup.querySelector('input[name="__VIEWSTATE"]')?.getAttribute("value") || "";
    const mVsg = masterSoup.querySelector('input[name="__VIEWSTATEGENERATOR"]')?.getAttribute("value") || "";
    const mEv = masterSoup.querySelector('input[name="__EVENTVALIDATION"]')?.getAttribute("value") || "";
    const logoutBody = new URLSearchParams({
      __EVENTTARGET: "lnkLogOut",
      __EVENTARGUMENT: "",
      __VIEWSTATE: mVs,
      __VIEWSTATEGENERATOR: mVsg,
      __EVENTVALIDATION: mEv
    });
    await req(jar, `${base}/StudentMaster.aspx`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Origin: ORIGIN,
        Referer: `${base}/StudentMaster.aspx`
      },
      body: logoutBody.toString()
    });
    delete jar.frmAuth;
    delete jar[".ASPXAUTH"];
    return true;
  } catch {
    return false;
  }
}
async function login(studentId, password, portalSlug, isRetry = false) {
  const jar = getSessionJar(portalSlug, studentId);
  const base = webBase(portalSlug);
  const loginUrl = `${base}/default.aspx?ReturnUrl=%2f${portalSlug}%2fStudentMaster.aspx`;
  const soup = parse(await (await req(jar, loginUrl)).text());
  const body = new URLSearchParams({
    __VIEWSTATE: inputValue(soup, "__VIEWSTATE"),
    __VIEWSTATEGENERATOR: inputValue(soup, "__VIEWSTATEGENERATOR"),
    __EVENTVALIDATION: inputValue(soup, "__EVENTVALIDATION"),
    txtId2: studentId,
    txtPwd2: password,
    hdnpwd2: encryptPassword(password),
    "imgBtn2.x": "0",
    "imgBtn2.y": "0"
  });
  const post = await req(jar, loginUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Origin: ORIGIN,
      Referer: loginUrl
    },
    body: body.toString()
  });
  const html = await post.text();
  const stillOnLoginPage = /txtId2/.test(html);
  const portalError = stillOnLoginPage ? extractPortalError(html) : null;
  if (portalError && /log\s*out/i.test(portalError) && !isRetry) {
    if (false) console.warn("[portal] clearing conflicting student session and retrying login...");
    clearSession();
    await portalLogout(jar, base);
    return login(studentId, password, portalSlug, true);
  }
  const hasAuthCookie = Boolean(
    jar.frmAuth || jar[".ASPXAUTH"] || Object.keys(jar).some((k) => /auth/i.test(k))
  );
  const authenticated = !portalError && (hasAuthCookie || !stillOnLoginPage);
  if (!authenticated) {
    clearSession(portalSlug, studentId);
  }
  if (false) {
    console.warn(
      "[portal] login",
      portalSlug,
      post.status,
      authenticated ? "ok" : `failed: ${portalError || "still-login-form"}`,
      Object.keys(jar).join(",") || "(no cookies)"
    );
  }
  return { jar, base, loginUrl, authenticated, error: portalError || void 0 };
}
function classifyTables(html) {
  const soup = parse(html);
  const timetable = [];
  const allocation = [];
  for (const table of soup.querySelectorAll("table")) {
    const rows = table.querySelectorAll("tr");
    if (!rows.length) continue;
    const allText = Array.from(rows).flatMap((row) => Array.from(row.querySelectorAll("td, th")).map((c) => cellText(c))).join(" ").toLowerCase();
    const dest = ["day", "monday", "tuesday", "wednesday"].some((k) => allText.includes(k)) ? timetable : ["subject code", "subject name", "faculty", "subject"].some((k) => allText.includes(k)) ? allocation : null;
    if (!dest) continue;
    for (const row of rows) {
      const cells = rowCells(row);
      if (cells.length && cells.some(Boolean)) dest.push(cells);
    }
  }
  return { timetable, allocation, soup };
}
function nextTable(el) {
  let sib = el.nextElementSibling;
  while (sib) {
    if (sib.tagName === "TABLE") return sib;
    sib = sib.nextElementSibling;
  }
  return null;
}
var BIO_KEY_MAP = {
  "Admission.No": "admission_no",
  RollNo: "roll_no",
  Name: "name",
  Course: "course",
  Branch: "branch",
  Semester: "semester",
  Gender: "gender",
  DOB: "dob",
  Nationality: "nationality",
  Religion: "religion",
  "Entrance Type": "entrance_type",
  "EAMCET/ECET Rank": "eamcet_rank",
  "Seat Type": "seat_type",
  "Category & Caste": "category_caste",
  "Joining Date": "joining_date",
  "Phone.No": "phone",
  "Mobile.No": "mobile",
  Email: "email",
  "Aadhar.No": "aadhar_no",
  Scholarship: "scholarship",
  "Father Name": "father_name",
  "Mother Name": "mother_name",
  "Father Mobile.No": "father_mobile",
  "Mother Mobile.No": "mother_mobile",
  "Annual Income": "annual_income",
  "Correspondence Address": "correspondence_address",
  "Permanent Address": "permanent_address"
};
async function resolveProfileAshx(jar, base, slug) {
  const page = await req(jar, `${base}/Academics/StudentProfile.aspx?scrid=17`);
  const html = await page.text();
  const match = html.match(new RegExp(`src=["'](/${slug}/ajax/StudentProfile[^"']+\\.ashx)["']`, "i")) || html.match(new RegExp(`["'](/${slug}/ajax/StudentProfile[^"']+\\.ashx)["']`, "i"));
  if (match) return `${ORIGIN}${match[1]}`;
  return `${base}/ajax/${PROFILE_ASHX_FALLBACK}`;
}
function requireCreds(creds) {
  const student_id = creds.student_id?.trim();
  const password = creds.password ?? "";
  if (!student_id || !password) {
    return { error: "Missing student_id, password, or code" };
  }
  return { student_id, password };
}

// ../MobileApplication/src/lib/college-portal/viit.ts
var CAMPUS = {
  code: "viit",
  slug: "vignanit",
  attendanceTarget: 0.75
};
var BASE = webBase(CAMPUS.slug);
async function verifyCredentials(creds) {
  const resolved = requireCreds(creds);
  if ("error" in resolved) return { success: false, error: resolved.error };
  try {
    const result = await login(resolved.student_id, resolved.password, CAMPUS.slug);
    if (!result.authenticated) {
      return { success: false, error: result.error || "Invalid registration number or password" };
    }
    return { success: true };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Connection failed";
    if (false) console.warn("[viit] verify error", msg);
    return { success: false, error: msg };
  }
}
async function fetchAttendance(creds) {
  const resolved = requireCreds(creds);
  if ("error" in resolved) return resolved;
  const { student_id, password } = resolved;
  const target = CAMPUS.attendanceTarget;
  const gap = 1 - target;
  try {
    const result = await login(student_id, password, CAMPUS.slug);
    const { jar, authenticated } = result;
    if (!authenticated) {
      return { error: result.error || "Invalid registration number or password" };
    }
    const resp = await req(jar, `${BASE}/Academics/studentacadamicregister.aspx?scrid=2`);
    const html = await resp.text();
    const soup = parse2(html);
    if (/txtId2/.test(html)) {
      clearSession(CAMPUS.slug, student_id);
      return { error: "Session expired, please try again" };
    }
    const table = soup.querySelector("#tblReport table") ?? soup.querySelector("#tblReport") ?? soup.querySelector("#tblReportTable");
    const parsedRows = tableRows(table);
    if (!parsedRows.length) {
      if (false) {
        console.warn("[viit] attendance table missing", {
          status: resp.status,
          title: soup.querySelector("title")?.text?.trim()
        });
      }
      return { error: "Attendance table not found" };
    }
    const roll_number = parsedRows[3]?.[1] ?? student_id;
    const headers = parsedRows[6] ?? [];
    const dataRows = parsedRows.slice(7);
    const subjectwise_summary = [];
    let total_attended = 0;
    let total_held = 0;
    for (const row of dataRows) {
      if (row.length < 4) continue;
      const subject_name = row[1].trim();
      if (subject_name.toLowerCase() === "subject") continue;
      const attedHeld = row[row.length - 2];
      const percentageRaw = row[row.length - 1];
      if (!attedHeld.includes("/")) continue;
      const parts = attedHeld.split("/");
      const attended = Number.parseInt(parts[0], 10);
      const held = Number.parseInt(parts[1], 10);
      if (Number.isNaN(attended) || Number.isNaN(held) || held === 0) continue;
      let percentage = Number.parseFloat(percentageRaw);
      if (Number.isNaN(percentage)) percentage = Math.round(attended / held * 1e4) / 100;
      total_attended += attended;
      total_held += held;
      const pctOk = percentage >= target * 100;
      subjectwise_summary.push({
        subject_name,
        attended,
        held,
        percentage: `${percentage}%`,
        hours_can_skip: pctOk ? Math.trunc((attended - target * held) / target) : 0,
        hours_needed: pctOk ? 0 : Math.trunc((target * held - attended) / gap)
      });
    }
    const total_percentage = total_held ? Math.round(total_attended / total_held * 1e4) / 100 : 0;
    const totalOk = total_percentage >= target * 100;
    return {
      roll_number,
      total_info: {
        total_attended,
        total_held,
        total_percentage: `${total_percentage}%`,
        hours_can_skip: totalOk ? Math.trunc((total_attended - target * total_held) / target) : 0,
        additional_hours_needed: totalOk ? 0 : Math.trunc((target * total_held - total_attended) / gap)
      },
      subjectwise_summary,
      attendance_table: { headers, rows: dataRows }
    };
  } catch (e) {
    const error = e instanceof Error ? e.message : "VIIT attendance fetch failed";
    if (false) console.warn("[viit] attendance error", error);
    return { error };
  }
}
async function fetchTimetable(creds) {
  const resolved = requireCreds(creds);
  if ("error" in resolved) return resolved;
  const { student_id, password } = resolved;
  try {
    const { jar, authenticated } = await login(student_id, password, CAMPUS.slug);
    if (!authenticated) return { error: "Invalid registration number or password" };
    const timetableUrl = `${BASE}/Academics/TimeTableReport.aspx`;
    const page = await req(jar, `${timetableUrl}?scrid=18`);
    const pageText = await page.text();
    const match = pageText.match(new RegExp(`src="(/${CAMPUS.slug}/ajax/Academics_TimeTableReport[^"]+\\.ashx)"`));
    if (!match) return { error: "Could not find AJAX endpoint URL" };
    const ajaxUrl = `https://webprosindia.com${match[1]}?_method=getTimeTableReport&_session=r`;
    const ajaxRes = await req(jar, ajaxUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "X-Requested-With": "XMLHttpRequest",
        Referer: `${timetableUrl}?scrid=18`
      },
      body: ""
    });
    if (ajaxRes.status !== 200) return { error: `Failed to fetch timetable data: ${ajaxRes.status}` };
    const ajaxText = await ajaxRes.text();
    try {
      const result = JSON.parse(ajaxText);
      if (result && typeof result === "object" && result.error) return { error: result.error };
      const htmlContent = typeof result === "string" ? result : result?.value || result?.d;
      if (!htmlContent) return { error: "No timetable data returned", response: result };
      const { timetable, allocation, soup } = classifyTables(htmlContent);
      if (!soup.querySelectorAll("table").length) {
        return { error: "No tables found in response", html_preview: String(htmlContent).slice(0, 500) };
      }
      return { timetable, subject_allocation: allocation };
    } catch {
      const { timetable, allocation, soup } = classifyTables(ajaxText);
      if (soup.querySelectorAll("table").length) {
        return { timetable, subject_allocation: allocation };
      }
      return { error: "Invalid response format", response_preview: ajaxText.slice(0, 500) };
    }
  } catch (e) {
    return { error: `Error parsing VIIT timetable: ${e instanceof Error ? e.message : String(e)}` };
  }
}
async function fetchRegister(creds) {
  const resolved = requireCreds(creds);
  if ("error" in resolved) return resolved;
  const { student_id, password } = resolved;
  try {
    const { jar, authenticated } = await login(student_id, password, CAMPUS.slug);
    if (!authenticated) return { error: "Invalid registration number or password" };
    const resp = await req(jar, `${BASE}/Academics/studentacadamicregister.aspx?scrid=2`, {
      headers: {
        Referer: `${BASE}/StudentMaster.aspx`
      }
    });
    const html = await resp.text();
    const soup = parse2(html);
    const table = soup.querySelector("#tblReport table");
    if (!table) return { error: "Attendance table not found" };
    const parsedRows = tableRows(table);
    if (parsedRows.length < 7) return { error: "Failed to parse attendance data" };
    const roll_number = parsedRows[3]?.[1] ?? student_id;
    return {
      roll_number,
      attendance_table: {
        headers: parsedRows[6],
        rows: parsedRows.slice(7)
      }
    };
  } catch (e) {
    return { error: `Error parsing VIIT register: ${e instanceof Error ? e.message : String(e)}` };
  }
}
async function fetchProfile(creds) {
  const resolved = requireCreds(creds);
  if ("error" in resolved) return resolved;
  const { student_id, password } = resolved;
  try {
    const { jar, authenticated } = await login(student_id, password, CAMPUS.slug);
    if (!authenticated) return { error: "Invalid registration number or password" };
    const profileUrl = await resolveProfileAshx(jar, BASE, CAMPUS.slug);
    const profileRes = await req(jar, `${profileUrl}?_method=ShowStudentProfileNew&_session=rw`, {
      method: "POST",
      headers: {
        Referer: `${BASE}/Academics/StudentProfile.aspx?scrid=17`,
        Accept: "*/*",
        "Content-Type": "text/plain;charset=UTF-8",
        Origin: "https://webprosindia.com",
        "X-Requested-With": "XMLHttpRequest"
      },
      body: `RollNo=${student_id}
isImageDisplay=false`
    });
    if (!profileRes.ok) return { error: `Failed to fetch profile: ${profileRes.status}` };
    const profSoup = parse2((await profileRes.text()).replace(/\\'/g, "'"));
    const bio = {};
    const bioDiv = profSoup.querySelector("#divProfile_BioData");
    if (bioDiv) {
      for (const row of bioDiv.querySelectorAll("tr")) {
        const tds = row.querySelectorAll("td");
        let i = 0;
        while (i < tds.length) {
          const label = cellText(tds[i]);
          if (i + 2 < tds.length && cellText(tds[i + 1]) === ":") {
            const value = cellText(tds[i + 2]).replace(/\r\n/g, ", ");
            if (label && value) bio[label] = value;
            i += 3;
          } else {
            i += 1;
          }
        }
      }
    }
    const mappedBio = Object.fromEntries(
      Object.entries(bio).filter(([, v]) => v).map(([k, v]) => [BIO_KEY_MAP[k] ?? k, v])
    );
    const feeResult = {};
    const yearFees = {};
    let currentYear = null;
    let lastFee = null;
    const feeDiv = profSoup.querySelector("#divProfile_Fees");
    if (feeDiv) {
      for (const row of feeDiv.querySelectorAll("tr")) {
        const cells = row.querySelectorAll("td").map((td) => cellText(td).replace(/,/g, ""));
        const classes = (row.getAttribute("class") || "").split(/\s+/).filter(Boolean);
        if (!cells.length) continue;
        if (classes.includes("reportHeading2WithBackground")) {
          const text = cells[0];
          if (text.toUpperCase().includes("YEAR") && !text.toUpperCase().includes("TOTAL") && !text.toUpperCase().includes("GRAND")) {
            currentYear = text;
            yearFees[currentYear] = [];
          } else if (text.toUpperCase().includes("TOTAL") && !text.toUpperCase().includes("GRAND")) {
            if (currentYear && cells.length >= 6) {
              const yearTotals = feeResult.year_totals ?? {};
              yearTotals[currentYear] = {
                fee_amount: cells.length >= 9 ? cells[cells.length - 9] : "",
                concession: cells.length >= 8 ? cells[cells.length - 8] : "",
                payable: cells.length >= 7 ? cells[cells.length - 7] : "",
                paid: cells.length >= 6 ? cells[cells.length - 6] : "",
                due: cells.length >= 3 ? cells[cells.length - 3] : "",
                excess_paid: cells.length >= 2 ? cells[cells.length - 2] : "0",
                refund: cells.length >= 1 ? cells[cells.length - 1] : "0"
              };
              feeResult.year_totals = yearTotals;
            }
          } else if (text.toUpperCase().includes("GRAND") && cells.length >= 6) {
            feeResult.grand_total = {
              fee_amount: cells.length >= 9 ? cells[cells.length - 9] : "",
              concession: cells.length >= 8 ? cells[cells.length - 8] : "",
              payable: cells.length >= 7 ? cells[cells.length - 7] : "",
              paid: cells.length >= 6 ? cells[cells.length - 6] : "",
              due: cells.length >= 3 ? cells[cells.length - 3] : "",
              excess_paid: cells.length >= 2 ? cells[cells.length - 2] : "0",
              refund: cells.length >= 1 ? cells[cells.length - 1] : "0"
            };
          }
        } else if (classes.includes("reportHeading1") && cells.length) {
          feeResult.balance_in_words = cells.length > 1 ? cells[cells.length - 1] : cells[0];
        } else if (currentYear) {
          if (cells.length >= 5 && /^\d+$/.test(cells[0])) {
            const feeItem = {
              sl_no: cells[0],
              fee_name: cells[1],
              fee_amount: cells[2],
              concession: cells[3],
              payable: cells[4],
              payments: cells.length > 5 ? [{ paid: cells[5] ?? "", rec_no: cells[6] ?? "", rec_date: cells[7] ?? "" }] : []
            };
            yearFees[currentYear].push(feeItem);
            lastFee = feeItem;
          } else if (cells.length >= 3 && lastFee) {
            lastFee.payments.push({
              paid: cells[0] ?? "",
              rec_no: cells[1] ?? "",
              rec_date: cells[2] ?? ""
            });
          }
        }
      }
      feeResult.fee_items = yearFees;
    }
    const performancePast = { cgpa: "NA", credits: "NA", percentage: "NA", semesters: [] };
    const pastDiv = profSoup.querySelector("#divProfile_Past");
    if (pastDiv) {
      for (const span of pastDiv.querySelectorAll("span")) {
        const text = span.text.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
        if (text.includes("CGPA") && text.includes("Credits")) {
          const parts = text.split(" ");
          for (let i = 0; i < parts.length; i++) {
            if (parts[i] === "CGPA:" && parts[i + 1]) performancePast.cgpa = parts[i + 1];
            else if (parts[i] === "Credits:" && parts[i + 1]) performancePast.credits = parts[i + 1];
            else if (parts[i] === "%" && i > 0) performancePast.percentage = parts[i - 1];
          }
          break;
        }
      }
      for (const span of pastDiv.querySelectorAll("span.reportHeading2")) {
        const semName = cellText(span);
        if (semName.toUpperCase().includes("EXTERNAL")) continue;
        const table = nextTable(span);
        if (!table) continue;
        const rows = table.querySelectorAll("tr");
        if (rows.length < 2) continue;
        const headerCells = rows[0].querySelectorAll("td").map(cellText);
        const subjects = headerCells.slice(1);
        const semData = { semester: semName, subjects: {}, sgpa: null, credits: null };
        if (rows.length > 1) {
          const grades = rows[1].querySelectorAll("td").map(cellText).slice(1);
          subjects.forEach((subj, i) => {
            if (i >= grades.length) return;
            if (subj === "SGPA") semData.sgpa = grades[i];
            else semData.subjects[subj] = { grade: grades[i] };
          });
        }
        if (rows.length > 2) {
          const credits = rows[2].querySelectorAll("td").map(cellText).slice(1);
          subjects.forEach((subj, i) => {
            if (i >= credits.length) return;
            if (subj === "SGPA") semData.credits = credits[i];
            else if (semData.subjects[subj]) semData.subjects[subj].credits = credits[i];
          });
        }
        performancePast.semesters.push(semData);
      }
    }
    return {
      bio: mappedBio,
      fee_details: feeResult,
      performance_past: performancePast
    };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "VIIT profile fetch failed" };
  }
}

// ../MobileApplication/src/lib/college-portal/view.ts
var view_exports = {};
__export(view_exports, {
  CAMPUS: () => CAMPUS2,
  fetchAttendance: () => fetchAttendance2,
  fetchProfile: () => fetchProfile2,
  fetchRegister: () => fetchRegister2,
  fetchTimetable: () => fetchTimetable2,
  verifyCredentials: () => verifyCredentials2
});
import { parse as parse3 } from "node-html-parser";
var CAMPUS2 = {
  code: "view",
  slug: "vignanvskp",
  attendanceTarget: 0.75
};
var BASE2 = webBase(CAMPUS2.slug);
async function verifyCredentials2(creds) {
  const resolved = requireCreds(creds);
  if ("error" in resolved) return { success: false, error: resolved.error };
  try {
    const result = await login(resolved.student_id, resolved.password, CAMPUS2.slug);
    if (!result.authenticated) {
      return { success: false, error: result.error || "Invalid registration number or password" };
    }
    return { success: true };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Connection failed";
    if (false) console.warn("[view] verify error", msg);
    return { success: false, error: msg };
  }
}
async function fetchAttendance2(creds) {
  const resolved = requireCreds(creds);
  if ("error" in resolved) return resolved;
  const { student_id, password } = resolved;
  const target = CAMPUS2.attendanceTarget;
  const gap = 1 - target;
  try {
    const result = await login(student_id, password, CAMPUS2.slug);
    const { jar, authenticated } = result;
    if (!authenticated) {
      return { error: result.error || "Invalid registration number or password" };
    }
    const resp = await req(jar, `${BASE2}/Academics/studentacadamicregister.aspx?scrid=2`);
    const html = await resp.text();
    const soup = parse3(html);
    if (/txtId2/.test(html)) {
      clearSession(CAMPUS2.slug, student_id);
      return { error: "Session expired, please try again" };
    }
    const table = soup.querySelector("#tblReport table") ?? soup.querySelector("#tblReport") ?? soup.querySelector("#tblReportTable");
    const parsedRows = tableRows(table);
    if (!parsedRows.length) {
      if (false) {
        console.warn("[view] attendance table missing", {
          status: resp.status,
          title: soup.querySelector("title")?.text?.trim()
        });
      }
      return { error: "Attendance table not found" };
    }
    const roll_number = parsedRows[3]?.[1] ?? student_id;
    const headers = parsedRows[6] ?? [];
    const dataRows = parsedRows.slice(7);
    const subjectwise_summary = [];
    let total_attended = 0;
    let total_held = 0;
    for (const row of dataRows) {
      if (row.length < 4) continue;
      const subject_name = row[1].trim();
      if (subject_name.toLowerCase() === "subject") continue;
      const attedHeld = row[row.length - 2];
      const percentageRaw = row[row.length - 1];
      if (!attedHeld.includes("/")) continue;
      const parts = attedHeld.split("/");
      const attended = Number.parseInt(parts[0], 10);
      const held = Number.parseInt(parts[1], 10);
      if (Number.isNaN(attended) || Number.isNaN(held) || held === 0) continue;
      let percentage = Number.parseFloat(percentageRaw);
      if (Number.isNaN(percentage)) percentage = Math.round(attended / held * 1e4) / 100;
      total_attended += attended;
      total_held += held;
      const pctOk = percentage >= target * 100;
      subjectwise_summary.push({
        subject_name,
        attended,
        held,
        percentage: `${percentage}%`,
        hours_can_skip: pctOk ? Math.trunc((attended - target * held) / target) : 0,
        hours_needed: pctOk ? 0 : Math.trunc((target * held - attended) / gap)
      });
    }
    const total_percentage = total_held ? Math.round(total_attended / total_held * 1e4) / 100 : 0;
    const totalOk = total_percentage >= target * 100;
    return {
      roll_number,
      total_info: {
        total_attended,
        total_held,
        total_percentage: `${total_percentage}%`,
        hours_can_skip: totalOk ? Math.trunc((total_attended - target * total_held) / target) : 0,
        additional_hours_needed: totalOk ? 0 : Math.trunc((target * total_held - total_attended) / gap)
      },
      subjectwise_summary,
      attendance_table: { headers, rows: dataRows }
    };
  } catch (e) {
    const error = e instanceof Error ? e.message : "VIEW attendance fetch failed";
    if (false) console.warn("[view] attendance error", error);
    return { error };
  }
}
async function fetchTimetable2(creds) {
  const resolved = requireCreds(creds);
  if ("error" in resolved) return resolved;
  const { student_id, password } = resolved;
  try {
    const { jar, authenticated } = await login(student_id, password, CAMPUS2.slug);
    if (!authenticated) return { error: "Invalid registration number or password" };
    const timetableUrl = `${BASE2}/Academics/TimeTableReport.aspx`;
    const page = await req(jar, `${timetableUrl}?scrid=18`);
    const pageText = await page.text();
    const match = pageText.match(new RegExp(`src="(/${CAMPUS2.slug}/ajax/Academics_TimeTableReport[^"]+\\.ashx)"`));
    if (!match) return { error: "Could not find AJAX endpoint URL" };
    const ajaxUrl = `https://webprosindia.com${match[1]}?_method=getTimeTableReport&_session=r`;
    const ajaxRes = await req(jar, ajaxUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "X-Requested-With": "XMLHttpRequest",
        Referer: `${timetableUrl}?scrid=18`
      },
      body: ""
    });
    if (ajaxRes.status !== 200) return { error: `Failed to fetch timetable data: ${ajaxRes.status}` };
    const ajaxText = await ajaxRes.text();
    try {
      const result = JSON.parse(ajaxText);
      if (result && typeof result === "object" && result.error) return { error: result.error };
      const htmlContent = typeof result === "string" ? result : result?.value || result?.d;
      if (!htmlContent) return { error: "No timetable data returned", response: result };
      const { timetable, allocation, soup } = classifyTables(htmlContent);
      if (!soup.querySelectorAll("table").length) {
        return { error: "No tables found in response", html_preview: String(htmlContent).slice(0, 500) };
      }
      return { timetable, subject_allocation: allocation };
    } catch {
      const { timetable, allocation, soup } = classifyTables(ajaxText);
      if (soup.querySelectorAll("table").length) {
        return { timetable, subject_allocation: allocation };
      }
      return { error: "Invalid response format", response_preview: ajaxText.slice(0, 500) };
    }
  } catch (e) {
    return { error: `Error parsing VIEW timetable: ${e instanceof Error ? e.message : String(e)}` };
  }
}
async function fetchRegister2(creds) {
  const resolved = requireCreds(creds);
  if ("error" in resolved) return resolved;
  const { student_id, password } = resolved;
  try {
    const { jar, authenticated } = await login(student_id, password, CAMPUS2.slug);
    if (!authenticated) return { error: "Invalid registration number or password" };
    const resp = await req(jar, `${BASE2}/Academics/studentacadamicregister.aspx?scrid=2`, {
      headers: {
        Referer: `${BASE2}/StudentMaster.aspx`
      }
    });
    const html = await resp.text();
    const soup = parse3(html);
    const table = soup.querySelector("#tblReport table");
    if (!table) return { error: "Attendance table not found" };
    const parsedRows = tableRows(table);
    if (parsedRows.length < 7) return { error: "Failed to parse attendance data" };
    const roll_number = parsedRows[3]?.[1] ?? student_id;
    return {
      roll_number,
      attendance_table: {
        headers: parsedRows[6],
        rows: parsedRows.slice(7)
      }
    };
  } catch (e) {
    return { error: `Error parsing VIEW register: ${e instanceof Error ? e.message : String(e)}` };
  }
}
async function fetchProfile2(creds) {
  const resolved = requireCreds(creds);
  if ("error" in resolved) return resolved;
  const { student_id, password } = resolved;
  try {
    const { jar, authenticated } = await login(student_id, password, CAMPUS2.slug);
    if (!authenticated) return { error: "Invalid registration number or password" };
    const profileUrl = await resolveProfileAshx(jar, BASE2, CAMPUS2.slug);
    const profileRes = await req(jar, `${profileUrl}?_method=ShowStudentProfileNew&_session=rw`, {
      method: "POST",
      headers: {
        Referer: `${BASE2}/Academics/StudentProfile.aspx?scrid=17`,
        Accept: "*/*",
        "Content-Type": "text/plain;charset=UTF-8",
        Origin: "https://webprosindia.com",
        "X-Requested-With": "XMLHttpRequest"
      },
      body: `RollNo=${student_id}
isImageDisplay=false`
    });
    if (!profileRes.ok) return { error: `Failed to fetch profile: ${profileRes.status}` };
    const profSoup = parse3((await profileRes.text()).replace(/\\'/g, "'"));
    const bio = {};
    const bioDiv = profSoup.querySelector("#divProfile_BioData");
    if (bioDiv) {
      for (const row of bioDiv.querySelectorAll("tr")) {
        const tds = row.querySelectorAll("td");
        let i = 0;
        while (i < tds.length) {
          const label = cellText(tds[i]);
          if (i + 2 < tds.length && cellText(tds[i + 1]) === ":") {
            const value = cellText(tds[i + 2]).replace(/\r\n/g, ", ");
            if (label && value) bio[label] = value;
            i += 3;
          } else {
            i += 1;
          }
        }
      }
    }
    const mappedBio = Object.fromEntries(
      Object.entries(bio).filter(([, v]) => v).map(([k, v]) => [BIO_KEY_MAP[k] ?? k, v])
    );
    const feeResult = {};
    const yearFees = {};
    let currentYear = null;
    let lastFee = null;
    const feeDiv = profSoup.querySelector("#divProfile_Fees");
    if (feeDiv) {
      for (const row of feeDiv.querySelectorAll("tr")) {
        const cells = row.querySelectorAll("td").map((td) => cellText(td).replace(/,/g, ""));
        const classes = (row.getAttribute("class") || "").split(/\s+/).filter(Boolean);
        if (!cells.length) continue;
        if (classes.includes("reportHeading2WithBackground")) {
          const text = cells[0];
          if (text.toUpperCase().includes("YEAR") && !text.toUpperCase().includes("TOTAL") && !text.toUpperCase().includes("GRAND")) {
            currentYear = text;
            yearFees[currentYear] = [];
          } else if (text.toUpperCase().includes("TOTAL") && !text.toUpperCase().includes("GRAND")) {
            if (currentYear && cells.length >= 6) {
              const yearTotals = feeResult.year_totals ?? {};
              yearTotals[currentYear] = {
                fee_amount: cells.length >= 9 ? cells[cells.length - 9] : "",
                concession: cells.length >= 8 ? cells[cells.length - 8] : "",
                payable: cells.length >= 7 ? cells[cells.length - 7] : "",
                paid: cells.length >= 6 ? cells[cells.length - 6] : "",
                due: cells.length >= 3 ? cells[cells.length - 3] : "",
                excess_paid: cells.length >= 2 ? cells[cells.length - 2] : "0",
                refund: cells.length >= 1 ? cells[cells.length - 1] : "0"
              };
              feeResult.year_totals = yearTotals;
            }
          } else if (text.toUpperCase().includes("GRAND") && cells.length >= 6) {
            feeResult.grand_total = {
              fee_amount: cells.length >= 9 ? cells[cells.length - 9] : "",
              concession: cells.length >= 8 ? cells[cells.length - 8] : "",
              payable: cells.length >= 7 ? cells[cells.length - 7] : "",
              paid: cells.length >= 6 ? cells[cells.length - 6] : "",
              due: cells.length >= 3 ? cells[cells.length - 3] : "",
              excess_paid: cells.length >= 2 ? cells[cells.length - 2] : "0",
              refund: cells.length >= 1 ? cells[cells.length - 1] : "0"
            };
          }
        } else if (classes.includes("reportHeading1") && cells.length) {
          feeResult.balance_in_words = cells.length > 1 ? cells[cells.length - 1] : cells[0];
        } else if (currentYear) {
          if (cells.length >= 5 && /^\d+$/.test(cells[0])) {
            const feeItem = {
              sl_no: cells[0],
              fee_name: cells[1],
              fee_amount: cells[2],
              concession: cells[3],
              payable: cells[4],
              payments: cells.length > 5 ? [{ paid: cells[5] ?? "", rec_no: cells[6] ?? "", rec_date: cells[7] ?? "" }] : []
            };
            yearFees[currentYear].push(feeItem);
            lastFee = feeItem;
          } else if (cells.length >= 3 && lastFee) {
            lastFee.payments.push({
              paid: cells[0] ?? "",
              rec_no: cells[1] ?? "",
              rec_date: cells[2] ?? ""
            });
          }
        }
      }
      feeResult.fee_items = yearFees;
    }
    const performancePast = { cgpa: "NA", credits: "NA", percentage: "NA", semesters: [] };
    const pastDiv = profSoup.querySelector("#divProfile_Past");
    if (pastDiv) {
      for (const span of pastDiv.querySelectorAll("span")) {
        const text = span.text.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
        if (text.includes("CGPA") && text.includes("Credits")) {
          const parts = text.split(" ");
          for (let i = 0; i < parts.length; i++) {
            if (parts[i] === "CGPA:" && parts[i + 1]) performancePast.cgpa = parts[i + 1];
            else if (parts[i] === "Credits:" && parts[i + 1]) performancePast.credits = parts[i + 1];
            else if (parts[i] === "%" && i > 0) performancePast.percentage = parts[i - 1];
          }
          break;
        }
      }
      for (const span of pastDiv.querySelectorAll("span.reportHeading2")) {
        const semName = cellText(span);
        if (semName.toUpperCase().includes("EXTERNAL")) continue;
        const table = nextTable(span);
        if (!table) continue;
        const rows = table.querySelectorAll("tr");
        if (rows.length < 2) continue;
        const headerCells = rows[0].querySelectorAll("td").map(cellText);
        const subjects = headerCells.slice(1);
        const semData = { semester: semName, subjects: {}, sgpa: null, credits: null };
        if (rows.length > 1) {
          const grades = rows[1].querySelectorAll("td").map(cellText).slice(1);
          subjects.forEach((subj, i) => {
            if (i >= grades.length) return;
            if (subj === "SGPA") semData.sgpa = grades[i];
            else semData.subjects[subj] = { grade: grades[i] };
          });
        }
        if (rows.length > 2) {
          const credits = rows[2].querySelectorAll("td").map(cellText).slice(1);
          subjects.forEach((subj, i) => {
            if (i >= credits.length) return;
            if (subj === "SGPA") semData.credits = credits[i];
            else if (semData.subjects[subj]) semData.subjects[subj].credits = credits[i];
          });
        }
        performancePast.semesters.push(semData);
      }
    }
    return {
      bio: mappedBio,
      fee_details: feeResult,
      performance_past: performancePast
    };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "VIEW profile fetch failed" };
  }
}

// ../MobileApplication/src/lib/college-portal/vpharma.ts
var vpharma_exports = {};
__export(vpharma_exports, {
  CAMPUS: () => CAMPUS3,
  fetchAttendance: () => fetchAttendance3,
  fetchProfile: () => fetchProfile3,
  fetchRegister: () => fetchRegister3,
  fetchTimetable: () => fetchTimetable3,
  verifyCredentials: () => verifyCredentials3
});
import { parse as parse4 } from "node-html-parser";
var CAMPUS3 = {
  code: "vpharma",
  slug: "vignanpharma",
  attendanceTarget: 0.8
};
var BASE3 = webBase(CAMPUS3.slug);
async function verifyCredentials3(creds) {
  const resolved = requireCreds(creds);
  if ("error" in resolved) return { success: false, error: resolved.error };
  try {
    const result = await login(resolved.student_id, resolved.password, CAMPUS3.slug);
    if (!result.authenticated) {
      return { success: false, error: result.error || "Invalid registration number or password" };
    }
    return { success: true };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Connection failed";
    if (false) console.warn("[vpharma] verify error", msg);
    return { success: false, error: msg };
  }
}
async function fetchAttendance3(creds) {
  const resolved = requireCreds(creds);
  if ("error" in resolved) return resolved;
  const { student_id, password } = resolved;
  const target = CAMPUS3.attendanceTarget;
  const gap = 1 - target;
  try {
    const result = await login(student_id, password, CAMPUS3.slug);
    const { jar, authenticated } = result;
    if (!authenticated) {
      return { error: result.error || "Invalid registration number or password" };
    }
    const resp = await req(jar, `${BASE3}/Academics/studentacadamicregister.aspx?scrid=2`);
    const html = await resp.text();
    const soup = parse4(html);
    if (/txtId2/.test(html)) {
      clearSession(CAMPUS3.slug, student_id);
      return { error: "Session expired, please try again" };
    }
    const table = soup.querySelector("#tblReport table") ?? soup.querySelector("#tblReport") ?? soup.querySelector("#tblReportTable");
    const parsedRows = tableRows(table);
    if (!parsedRows.length) {
      if (false) {
        console.warn("[vpharma] attendance table missing", {
          status: resp.status,
          title: soup.querySelector("title")?.text?.trim()
        });
      }
      return { error: "Attendance table not found" };
    }
    const roll_number = parsedRows[3]?.[1] ?? student_id;
    const headers = parsedRows[6] ?? [];
    const dataRows = parsedRows.slice(7);
    const subjectwise_summary = [];
    let total_attended = 0;
    let total_held = 0;
    for (const row of dataRows) {
      if (row.length < 4) continue;
      const subject_name = row[1].trim();
      if (subject_name.toLowerCase() === "subject") continue;
      const attedHeld = row[row.length - 2];
      const percentageRaw = row[row.length - 1];
      if (!attedHeld.includes("/")) continue;
      const parts = attedHeld.split("/");
      const attended = Number.parseInt(parts[0], 10);
      const held = Number.parseInt(parts[1], 10);
      if (Number.isNaN(attended) || Number.isNaN(held) || held === 0) continue;
      let percentage = Number.parseFloat(percentageRaw);
      if (Number.isNaN(percentage)) percentage = Math.round(attended / held * 1e4) / 100;
      total_attended += attended;
      total_held += held;
      const pctOk = percentage >= target * 100;
      subjectwise_summary.push({
        subject_name,
        attended,
        held,
        percentage: `${percentage}%`,
        hours_can_skip: pctOk ? Math.trunc((attended - target * held) / target) : 0,
        hours_needed: pctOk ? 0 : Math.trunc((target * held - attended) / gap)
      });
    }
    const total_percentage = total_held ? Math.round(total_attended / total_held * 1e4) / 100 : 0;
    const totalOk = total_percentage >= target * 100;
    return {
      roll_number,
      total_info: {
        total_attended,
        total_held,
        total_percentage: `${total_percentage}%`,
        hours_can_skip: totalOk ? Math.trunc((total_attended - target * total_held) / target) : 0,
        additional_hours_needed: totalOk ? 0 : Math.trunc((target * total_held - total_attended) / gap)
      },
      subjectwise_summary,
      attendance_table: { headers, rows: dataRows }
    };
  } catch (e) {
    const error = e instanceof Error ? e.message : "VPHARMA attendance fetch failed";
    if (false) console.warn("[vpharma] attendance error", error);
    return { error };
  }
}
async function fetchTimetable3(creds) {
  const resolved = requireCreds(creds);
  if ("error" in resolved) return resolved;
  const { student_id, password } = resolved;
  try {
    const { jar, authenticated } = await login(student_id, password, CAMPUS3.slug);
    if (!authenticated) return { error: "Invalid registration number or password" };
    const timetableUrl = `${BASE3}/Academics/TimeTableReport.aspx`;
    const page = await req(jar, `${timetableUrl}?scrid=18`);
    const pageText = await page.text();
    const match = pageText.match(new RegExp(`src="(/${CAMPUS3.slug}/ajax/Academics_TimeTableReport[^"]+\\.ashx)"`));
    if (!match) return { error: "Could not find AJAX endpoint URL" };
    const ajaxUrl = `https://webprosindia.com${match[1]}?_method=getTimeTableReport&_session=r`;
    const ajaxRes = await req(jar, ajaxUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        "X-Requested-With": "XMLHttpRequest",
        Referer: `${timetableUrl}?scrid=18`
      },
      body: ""
    });
    if (ajaxRes.status !== 200) return { error: `Failed to fetch timetable data: ${ajaxRes.status}` };
    const ajaxText = await ajaxRes.text();
    try {
      const result = JSON.parse(ajaxText);
      if (result && typeof result === "object" && result.error) return { error: result.error };
      const htmlContent = typeof result === "string" ? result : result?.value || result?.d;
      if (!htmlContent) return { error: "No timetable data returned", response: result };
      const { timetable, allocation, soup } = classifyTables(htmlContent);
      if (!soup.querySelectorAll("table").length) {
        return { error: "No tables found in response", html_preview: String(htmlContent).slice(0, 500) };
      }
      return { timetable, subject_allocation: allocation };
    } catch {
      const { timetable, allocation, soup } = classifyTables(ajaxText);
      if (soup.querySelectorAll("table").length) {
        return { timetable, subject_allocation: allocation };
      }
      return { error: "Invalid response format", response_preview: ajaxText.slice(0, 500) };
    }
  } catch (e) {
    return { error: `Error parsing VPHARMA timetable: ${e instanceof Error ? e.message : String(e)}` };
  }
}
async function fetchRegister3(creds) {
  const resolved = requireCreds(creds);
  if ("error" in resolved) return resolved;
  const { student_id, password } = resolved;
  try {
    const { jar, authenticated } = await login(student_id, password, CAMPUS3.slug);
    if (!authenticated) return { error: "Invalid registration number or password" };
    const resp = await req(jar, `${BASE3}/Academics/studentacadamicregister.aspx?scrid=2`, {
      headers: {
        Referer: `${BASE3}/StudentMaster.aspx`
      }
    });
    const html = await resp.text();
    const soup = parse4(html);
    const table = soup.querySelector("#tblReport table");
    if (!table) return { error: "Attendance table not found" };
    const parsedRows = tableRows(table);
    if (parsedRows.length < 7) return { error: "Failed to parse attendance data" };
    const roll_number = parsedRows[3]?.[1] ?? student_id;
    return {
      roll_number,
      attendance_table: {
        headers: parsedRows[6],
        rows: parsedRows.slice(7)
      }
    };
  } catch (e) {
    return { error: `Error parsing VPHARMA register: ${e instanceof Error ? e.message : String(e)}` };
  }
}
async function fetchProfile3(creds) {
  const resolved = requireCreds(creds);
  if ("error" in resolved) return resolved;
  const { student_id, password } = resolved;
  try {
    const { jar, authenticated } = await login(student_id, password, CAMPUS3.slug);
    if (!authenticated) return { error: "Invalid registration number or password" };
    const profileUrl = await resolveProfileAshx(jar, BASE3, CAMPUS3.slug);
    const profileRes = await req(jar, `${profileUrl}?_method=ShowStudentProfileNew&_session=rw`, {
      method: "POST",
      headers: {
        Referer: `${BASE3}/Academics/StudentProfile.aspx?scrid=17`,
        Accept: "*/*",
        "Content-Type": "text/plain;charset=UTF-8",
        Origin: "https://webprosindia.com",
        "X-Requested-With": "XMLHttpRequest"
      },
      body: `RollNo=${student_id}
isImageDisplay=false`
    });
    if (!profileRes.ok) return { error: `Failed to fetch profile: ${profileRes.status}` };
    const profSoup = parse4((await profileRes.text()).replace(/\\'/g, "'"));
    const bio = {};
    const bioDiv = profSoup.querySelector("#divProfile_BioData");
    if (bioDiv) {
      for (const row of bioDiv.querySelectorAll("tr")) {
        const tds = row.querySelectorAll("td");
        let i = 0;
        while (i < tds.length) {
          const label = cellText(tds[i]);
          if (i + 2 < tds.length && cellText(tds[i + 1]) === ":") {
            const value = cellText(tds[i + 2]).replace(/\r\n/g, ", ");
            if (label && value) bio[label] = value;
            i += 3;
          } else {
            i += 1;
          }
        }
      }
    }
    const mappedBio = Object.fromEntries(
      Object.entries(bio).filter(([, v]) => v).map(([k, v]) => [BIO_KEY_MAP[k] ?? k, v])
    );
    const feeResult = {};
    const yearFees = {};
    let currentYear = null;
    let lastFee = null;
    const feeDiv = profSoup.querySelector("#divProfile_Fees");
    if (feeDiv) {
      for (const row of feeDiv.querySelectorAll("tr")) {
        const cells = row.querySelectorAll("td").map((td) => cellText(td).replace(/,/g, ""));
        const classes = (row.getAttribute("class") || "").split(/\s+/).filter(Boolean);
        if (!cells.length) continue;
        if (classes.includes("reportHeading2WithBackground")) {
          const text = cells[0];
          if (text.toUpperCase().includes("YEAR") && !text.toUpperCase().includes("TOTAL") && !text.toUpperCase().includes("GRAND")) {
            currentYear = text;
            yearFees[currentYear] = [];
          } else if (text.toUpperCase().includes("TOTAL") && !text.toUpperCase().includes("GRAND")) {
            if (currentYear && cells.length >= 6) {
              const yearTotals = feeResult.year_totals ?? {};
              yearTotals[currentYear] = {
                fee_amount: cells.length >= 9 ? cells[cells.length - 9] : "",
                concession: cells.length >= 8 ? cells[cells.length - 8] : "",
                payable: cells.length >= 7 ? cells[cells.length - 7] : "",
                paid: cells.length >= 6 ? cells[cells.length - 6] : "",
                due: cells.length >= 3 ? cells[cells.length - 3] : "",
                excess_paid: cells.length >= 2 ? cells[cells.length - 2] : "0",
                refund: cells.length >= 1 ? cells[cells.length - 1] : "0"
              };
              feeResult.year_totals = yearTotals;
            }
          } else if (text.toUpperCase().includes("GRAND") && cells.length >= 6) {
            feeResult.grand_total = {
              fee_amount: cells.length >= 9 ? cells[cells.length - 9] : "",
              concession: cells.length >= 8 ? cells[cells.length - 8] : "",
              payable: cells.length >= 7 ? cells[cells.length - 7] : "",
              paid: cells.length >= 6 ? cells[cells.length - 6] : "",
              due: cells.length >= 3 ? cells[cells.length - 3] : "",
              excess_paid: cells.length >= 2 ? cells[cells.length - 2] : "0",
              refund: cells.length >= 1 ? cells[cells.length - 1] : "0"
            };
          }
        } else if (classes.includes("reportHeading1") && cells.length) {
          feeResult.balance_in_words = cells.length > 1 ? cells[cells.length - 1] : cells[0];
        } else if (currentYear) {
          if (cells.length >= 5 && /^\d+$/.test(cells[0])) {
            const feeItem = {
              sl_no: cells[0],
              fee_name: cells[1],
              fee_amount: cells[2],
              concession: cells[3],
              payable: cells[4],
              payments: cells.length > 5 ? [{ paid: cells[5] ?? "", rec_no: cells[6] ?? "", rec_date: cells[7] ?? "" }] : []
            };
            yearFees[currentYear].push(feeItem);
            lastFee = feeItem;
          } else if (cells.length >= 3 && lastFee) {
            lastFee.payments.push({
              paid: cells[0] ?? "",
              rec_no: cells[1] ?? "",
              rec_date: cells[2] ?? ""
            });
          }
        }
      }
      feeResult.fee_items = yearFees;
    }
    const performancePast = { cgpa: "NA", credits: "NA", percentage: "NA", semesters: [] };
    const pastDiv = profSoup.querySelector("#divProfile_Past");
    if (pastDiv) {
      for (const span of pastDiv.querySelectorAll("span")) {
        const text = span.text.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
        if (text.includes("CGPA") && text.includes("Credits")) {
          const parts = text.split(" ");
          for (let i = 0; i < parts.length; i++) {
            if (parts[i] === "CGPA:" && parts[i + 1]) performancePast.cgpa = parts[i + 1];
            else if (parts[i] === "Credits:" && parts[i + 1]) performancePast.credits = parts[i + 1];
            else if (parts[i] === "%" && i > 0) performancePast.percentage = parts[i - 1];
          }
          break;
        }
      }
      for (const span of pastDiv.querySelectorAll("span.reportHeading2")) {
        const semName = cellText(span);
        if (semName.toUpperCase().includes("EXTERNAL")) continue;
        const table = nextTable(span);
        if (!table) continue;
        const rows = table.querySelectorAll("tr");
        if (rows.length < 2) continue;
        const headerCells = rows[0].querySelectorAll("td").map(cellText);
        const subjects = headerCells.slice(1);
        const semData = { semester: semName, subjects: {}, sgpa: null, credits: null };
        if (rows.length > 1) {
          const grades = rows[1].querySelectorAll("td").map(cellText).slice(1);
          subjects.forEach((subj, i) => {
            if (i >= grades.length) return;
            if (subj === "SGPA") semData.sgpa = grades[i];
            else semData.subjects[subj] = { grade: grades[i] };
          });
        }
        if (rows.length > 2) {
          const credits = rows[2].querySelectorAll("td").map(cellText).slice(1);
          subjects.forEach((subj, i) => {
            if (i >= credits.length) return;
            if (subj === "SGPA") semData.credits = credits[i];
            else if (semData.subjects[subj]) semData.subjects[subj].credits = credits[i];
          });
        }
        performancePast.semesters.push(semData);
      }
    }
    return {
      bio: mappedBio,
      fee_details: feeResult,
      performance_past: performancePast
    };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "VPHARMA profile fetch failed" };
  }
}

// ../MobileApplication/src/lib/college-portal/index.ts
var CAMPUSES = {
  viit: viit_exports,
  view: view_exports,
  vpharma: vpharma_exports
};
function resolveCampus(code) {
  const key = code?.trim().toLowerCase() ?? "";
  if (!key) return { error: "Missing student_id, password, or code" };
  const campus = CAMPUSES[key];
  if (!campus) {
    return { error: "Invalid code", valid_codes: Object.keys(CAMPUSES) };
  }
  return campus;
}
async function verifyCredentials4(creds) {
  const campus = resolveCampus(creds.code);
  if ("error" in campus) return { success: false, error: campus.error };
  return campus.verifyCredentials(creds);
}
async function fetchAttendance4(creds) {
  const campus = resolveCampus(creds.code);
  if ("error" in campus) return campus;
  return campus.fetchAttendance(creds);
}
async function fetchTimetable4(creds) {
  const campus = resolveCampus(creds.code);
  if ("error" in campus) return campus;
  return campus.fetchTimetable(creds);
}
async function fetchRegister4(creds) {
  const campus = resolveCampus(creds.code);
  if ("error" in campus) return campus;
  return campus.fetchRegister(creds);
}
async function fetchProfile4(creds) {
  const campus = resolveCampus(creds.code);
  if ("error" in campus) return campus;
  return campus.fetchProfile(creds);
}
function getCampusConfig(code) {
  const campus = resolveCampus(code);
  if ("error" in campus) return null;
  return campus.CAMPUS;
}
if (false) {
  if (encryptPassword("26112007") !== "HpRxIZ7Yhpr1qxlagk/Gfg==") {
    throw new Error("college-portal: AES encrypt must match portal CBC/PKCS7");
  }
  if (CAMPUS.slug !== "vignanit" || CAMPUS2.slug !== "vignanvskp" || CAMPUS3.slug !== "vignanpharma") {
    throw new Error("college-portal: campus slugs must match webprosindia portals");
  }
  if (CAMPUS3.attendanceTarget !== 0.8) {
    throw new Error("college-portal: vpharma attendance target must be 80%");
  }
}
export {
  encryptPassword,
  fetchAttendance4 as fetchAttendance,
  fetchProfile4 as fetchProfile,
  fetchRegister4 as fetchRegister,
  fetchTimetable4 as fetchTimetable,
  getCampusConfig,
  verifyCredentials4 as verifyCredentials
};
