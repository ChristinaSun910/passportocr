"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  ChevronRight,
  Copy,
  Download,
  FileText,
  History,
  LogOut,
  PencilLine,
  RefreshCw,
  RotateCw,
  Save,
  ScanLine,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { PassportCamera } from "@/components/passport-camera";
import { countryLabel } from "@/lib/mrz";
import { recognizePassport } from "@/lib/ocr";
import {
  emptyPassportFields,
  rowToPassportScan,
  type HotelOption,
  type PassportFields,
  type PassportScan,
  type PassportScanRow,
} from "@/lib/passport-types";
import { createClient } from "@/utils/supabase/client";

type PassportAppProps = {
  demoMode: boolean;
  currentUser: string;
  availableHotels: HotelOption[];
  cloudConfigured: boolean;
};

type OcrProgress = {
  stage: "preparing" | "loading" | "reading" | "mrz" | "parsing";
  progress: number;
  label: string;
};

type AppView = "scan" | "history";

function dateText(value: string) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function dottedDate(value: string) {
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${match[1]}.${Number(match[2])}.${Number(match[3])}` : value || "—";
}

function isUsefulScan(scan: PassportScan) {
  return Boolean(
    scan.rawText.trim() ||
      scan.mrzText.trim() ||
      scan.fields.passportNumber.trim() ||
      scan.fields.fullName.trim(),
  );
}

function scanToText(scan: PassportScan) {
  const fields = scan.fields;
  return [
    "护照信息",
    "================",
    `证件类型：${fields.documentType || "—"}`,
    `签发国家/地区：${countryLabel(fields.issuingCountry) || "—"}`,
    `护照号码：${fields.passportNumber || "—"}`,
    `国籍：${countryLabel(fields.nationality) || "—"}`,
    `姓：${fields.surname || "—"}`,
    `名：${fields.givenNames || "—"}`,
    `姓名：${fields.fullName || "—"}`,
    `中文姓：${fields.chineseSurname || "—"}`,
    `中文名：${fields.chineseGivenNames || "—"}`,
    `性别：${fields.sex || "—"}`,
    `出生日期：${dottedDate(fields.birthDate)}`,
    `有效期至：${dottedDate(fields.expiryDate)}`,
    `个人号码：${fields.personalNumber || "—"}`,
    "",
    "机读码",
    "================",
    scan.mrzText || "—",
    "",
    "OCR 全文",
    "================",
    scan.rawText || "—",
  ].join("\n");
}

function scanPayload(scan: PassportScan) {
  const fields = scan.fields;
  return {
    hotel_id: scan.hotelId,
    document_type: fields.documentType,
    issuing_country: fields.issuingCountry,
    passport_number: fields.passportNumber,
    nationality: fields.nationality,
    surname: fields.surname,
    given_names: fields.givenNames,
    full_name: fields.fullName,
    sex: fields.sex,
    birth_date: fields.birthDate || null,
    expiry_date: fields.expiryDate || null,
    personal_number: fields.personalNumber,
    chinese_surname: fields.chineseSurname,
    chinese_given_names: fields.chineseGivenNames,
    raw_text: scan.rawText,
    mrz_text: scan.mrzText,
    mrz_valid: scan.mrzValid,
    mrz_score: scan.mrzScore,
    checks: scan.checks,
    ocr_confidence: scan.ocrConfidence,
    source: scan.source,
  };
}

function Field({
  label,
  name,
  value,
  onChange,
  placeholder,
  wide = false,
  type = "text",
}: {
  label: string;
  name: keyof PassportFields;
  value: string;
  onChange: (name: keyof PassportFields, value: string) => void;
  placeholder?: string;
  wide?: boolean;
  type?: "text" | "date";
}) {
  return (
    <label className={`passport-field ${wide ? "is-wide" : ""}`}>
      <span>{label}</span>
      <input
        type={type}
        value={value}
        onChange={(event) => onChange(name, event.target.value)}
        placeholder={placeholder}
      />
    </label>
  );
}

export function PassportApp({
  demoMode,
  currentUser,
  availableHotels,
  cloudConfigured,
}: PassportAppProps) {
  const router = useRouter();
  const supabaseRef = useRef(cloudConfigured ? createClient() : null);
  const [selectedHotelId, setSelectedHotelId] = useState(availableHotels[0]?.id ?? 1);
  const [view, setView] = useState<AppView>("scan");
  const [records, setRecords] = useState<PassportScan[]>([]);
  const [recordsLoading, setRecordsLoading] = useState(false);
  const [cloudError, setCloudError] = useState("");
  const [activeScan, setActiveScan] = useState<PassportScan | null>(null);
  const [originalImage, setOriginalImage] = useState<Blob | null>(null);
  const [rotation, setRotation] = useState(0);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState<OcrProgress>({
    stage: "preparing",
    progress: 0,
    label: "",
  });
  const [scanError, setScanError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");

  const selectedHotel = availableHotels.find((hotel) => hotel.id === selectedHotelId) || availableHotels[0];

  useEffect(() => {
    const savedHotelId = Number(window.localStorage.getItem("passport.hotelId"));
    const timer = window.setTimeout(() => {
      if (availableHotels.some((hotel) => hotel.id === savedHotelId)) {
        setSelectedHotelId(savedHotelId);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [availableHotels]);

  useEffect(() => {
    window.localStorage.setItem("passport.hotelId", String(selectedHotelId));
  }, [selectedHotelId]);

  const showNotice = useCallback((message: string) => {
    setNotice(message);
    window.setTimeout(() => {
      setNotice((current) => (current === message ? "" : current));
    }, 2400);
  }, []);

  const loadRecords = useCallback(async () => {
    setRecordsLoading(true);
    setCloudError("");
    try {
      if (demoMode || !supabaseRef.current) {
        const stored = window.localStorage.getItem(`passport.demo.${selectedHotelId}`);
        const storedRecords = stored ? (JSON.parse(stored) as PassportScan[]) : [];
        setRecords(
          storedRecords.map((record) => ({
            ...record,
            fields: { ...emptyPassportFields(), ...record.fields },
          })),
        );
        return;
      }

      const { data, error } = await supabaseRef.current
        .from("passport_scans")
        .select("*")
        .eq("hotel_id", selectedHotelId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      setRecords((data as PassportScanRow[] | null)?.map(rowToPassportScan) || []);
    } catch (error) {
      setRecords([]);
      const message = error instanceof Error ? error.message : "读取记录失败";
      setCloudError(
        message.includes("passport_scans")
          ? "共享数据库尚未执行护照扫描 SQL 迁移"
          : `读取云端记录失败：${message}`,
      );
    } finally {
      setRecordsLoading(false);
    }
  }, [demoMode, selectedHotelId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadRecords();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadRecords]);

  const processImage = useCallback(
    async (image: Blob, source: "camera" | "file", nextRotation: number) => {
      setBusy(true);
      setScanError("");
      setActiveScan(null);
      setProgress({ stage: "preparing", progress: 0.02, label: "优化护照画面" });
      try {
        const result = await recognizePassport(image, nextRotation, setProgress);
        setActiveScan({
          hotelId: selectedHotelId,
          fields: result.fields,
          rawText: result.rawText,
          mrzText: result.mrzText,
          mrzValid: result.mrzValid,
          mrzScore: result.mrzScore,
          checks: result.checks,
          ocrConfidence: result.ocrConfidence,
          source,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : "识别失败";
        setScanError(
          message.includes("traineddata") || message.includes("fetch")
            ? "本地 OCR 模型加载失败，请刷新后重试"
            : `识别失败：${message}`,
        );
      } finally {
        setBusy(false);
      }
    },
    [selectedHotelId],
  );

  const handleImage = useCallback(
    (image: Blob, source: "camera" | "file") => {
      setOriginalImage(image);
      setRotation(0);
      void processImage(image, source, 0);
    },
    [processImage],
  );

  function resetScan() {
    setActiveScan(null);
    setOriginalImage(null);
    setRotation(0);
    setScanError("");
    setProgress({ stage: "preparing", progress: 0, label: "" });
  }

  function changeHotel(nextHotelId: number) {
    if (nextHotelId === selectedHotelId) return;
    resetScan();
    setSelectedHotelId(nextHotelId);
  }

  async function rotateImage() {
    if (!originalImage || !activeScan || busy) return;
    const nextRotation = (rotation + 90) % 360;
    setRotation(nextRotation);
    await processImage(originalImage, activeScan.source, nextRotation);
  }

  function updateField(name: keyof PassportFields, value: string) {
    setActiveScan((current) => {
      if (!current) return current;
      return { ...current, fields: { ...current.fields, [name]: value } };
    });
  }

  function updateRawText(value: string) {
    setActiveScan((current) => (current ? { ...current, rawText: value } : current));
  }

  async function copyText() {
    if (!activeScan) return;
    try {
      await navigator.clipboard.writeText(scanToText(activeScan));
      showNotice("已复制全部文字");
    } catch {
      showNotice("浏览器未允许复制，请使用下载文本");
    }
  }

  function downloadText(scan: PassportScan = activeScan!) {
    if (!scan) return;
    const text = scanToText(scan);
    const blob = new Blob(["\ufeff", text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    const safeNumber = scan.fields.passportNumber.replace(/[^A-Z0-9]/gi, "") || "scan";
    anchor.href = url;
    anchor.download = `护照_${safeNumber}.txt`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  async function saveScan() {
    if (!activeScan || saving) return;
    if (!isUsefulScan(activeScan)) {
      showNotice("没有可保存的识别内容");
      return;
    }

    setSaving(true);
    setCloudError("");
    try {
      if (demoMode || !supabaseRef.current) {
        const fixed: PassportScan =
          activeScan.id
            ? activeScan
            : {
                ...activeScan,
                id: crypto.randomUUID(),
                createdAt: new Date().toISOString(),
              };
        const nextRecords = [fixed, ...records.filter((record) => record.id !== fixed.id)];
        setRecords(nextRecords);
        window.localStorage.setItem(
          `passport.demo.${selectedHotelId}`,
          JSON.stringify(nextRecords),
        );
        setActiveScan(fixed);
        showNotice("已保存到本机记录");
        return;
      }

      const payload = scanPayload(activeScan);
      const query = activeScan.id
        ? supabaseRef.current
            .from("passport_scans")
            .update(payload)
            .eq("id", activeScan.id)
            .eq("hotel_id", selectedHotelId)
        : supabaseRef.current.from("passport_scans").insert(payload);
      const { data, error } = await query.select("*").single();
      if (error) throw error;

      const saved = rowToPassportScan(data as PassportScanRow);
      setActiveScan(saved);
      setRecords((current) => [saved, ...current.filter((record) => record.id !== saved.id)]);
      showNotice(activeScan.id ? "修改已保存" : "护照文字已保存");
    } catch (error) {
      const message = error instanceof Error ? error.message : "保存失败";
      setCloudError(
        message.includes("passport_scans")
          ? "共享数据库尚未执行护照扫描 SQL 迁移"
          : `保存失败：${message}`,
      );
    } finally {
      setSaving(false);
    }
  }

  async function deleteScan(scan: PassportScan) {
    if (!scan.id) return;
    if (!window.confirm(`确认删除 ${scan.fields.fullName || scan.fields.passportNumber || "这条记录"}？`)) {
      return;
    }

    try {
      if (demoMode || !supabaseRef.current) {
        const nextRecords = records.filter((record) => record.id !== scan.id);
        setRecords(nextRecords);
        window.localStorage.setItem(
          `passport.demo.${selectedHotelId}`,
          JSON.stringify(nextRecords),
        );
      } else {
        const { error } = await supabaseRef.current
          .from("passport_scans")
          .delete()
          .eq("id", scan.id)
          .eq("hotel_id", selectedHotelId);
        if (error) throw error;
        setRecords((current) => current.filter((record) => record.id !== scan.id));
      }
      if (activeScan?.id === scan.id) resetScan();
      showNotice("记录已删除");
    } catch (error) {
      setCloudError(error instanceof Error ? `删除失败：${error.message}` : "删除失败");
    }
  }

  async function signOut() {
    if (demoMode || !supabaseRef.current) {
      router.replace("/login");
      return;
    }
    await supabaseRef.current.auth.signOut();
    router.replace("/login");
    router.refresh();
  }

  const filteredRecords = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return records;
    return records.filter((record) =>
      [
        record.fields.fullName,
        record.fields.passportNumber,
        record.fields.nationality,
        record.fields.surname,
        record.fields.givenNames,
        record.fields.personalNumber,
      ]
        .join(" ")
        .toLowerCase()
        .includes(term),
    );
  }, [records, search]);

  const hasNoRecognizedFields =
    activeScan &&
    !activeScan.fields.passportNumber &&
    !activeScan.fields.fullName &&
    !activeScan.mrzValid;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand-lockup">
          <span className="brand-icon" style={{ background: selectedHotel?.color }}>
            <ScanLine size={21} />
          </span>
          <div>
            <strong>雨禾护照扫描</strong>
            <span>文本工作台</span>
          </div>
        </div>

        <div className="hotel-select">
          <Building2 size={16} />
          <select
            aria-label="选择酒店"
            value={selectedHotelId}
            onChange={(event) => changeHotel(Number(event.target.value))}
            disabled={busy || saving}
          >
            {availableHotels.map((hotel) => (
              <option key={hotel.id} value={hotel.id}>
                {hotel.name}
              </option>
            ))}
          </select>
        </div>

        <nav className="app-tabs" aria-label="主导航">
          <button
            type="button"
            className={view === "scan" ? "is-active" : ""}
            onClick={() => setView("scan")}
          >
            <ScanLine size={17} />
            <span>扫描</span>
          </button>
          <button
            type="button"
            className={view === "history" ? "is-active" : ""}
            onClick={() => setView("history")}
          >
            <History size={17} />
            <span>记录</span>
            {records.length > 0 && <b>{records.length}</b>}
          </button>
        </nav>

        <div className="account-area">
          <div>
            <span>{currentUser}</span>
            <b>{demoMode ? "本机模式" : "共享账号"}</b>
          </div>
          <button type="button" className="icon-button" onClick={signOut} title="退出登录" aria-label="退出登录">
            <LogOut size={18} />
          </button>
        </div>
      </header>

      {(cloudError || scanError) && (
        <div className="global-alert" role="alert">
          <AlertTriangle size={17} />
          <span>{scanError || cloudError}</span>
          <button type="button" onClick={() => { setCloudError(""); setScanError(""); }} aria-label="关闭提示">
            <X size={16} />
          </button>
        </div>
      )}

      {view === "scan" ? (
        <main className="workspace scan-workspace">
          <div className="scanner-column">
            <div className="section-heading">
              <div>
                <span>CAMERA</span>
                <h1>扫描护照资料页</h1>
              </div>
              <div className="local-badge">
                <ShieldCheck size={15} />
                图片仅在本机处理
              </div>
            </div>

            <PassportCamera
              busy={busy}
              hasResult={Boolean(activeScan)}
              onImage={handleImage}
              onReset={resetScan}
            />

            {busy && (
              <div className="ocr-progress" aria-live="polite">
                <div>
                  <span>{progress.label}</span>
                  <b>{Math.round(progress.progress * 100)}%</b>
                </div>
                <div className="progress-track">
                  <i style={{ width: `${Math.max(5, progress.progress * 100)}%` }} />
                </div>
              </div>
            )}
          </div>

          <section className="result-card">
            {!activeScan ? (
              <div className="result-empty">
                <div><FileText size={30} /></div>
                <h2>等待扫描</h2>
                <p>拍摄或选择护照资料页后，结构化信息与全部文字会显示在这里。</p>
                <ul>
                  <li><Check size={15} />护照号、姓名、国籍、出生与有效期</li>
                  <li><Check size={15} />完整机读码与页面 OCR 文字</li>
                  <li><Check size={15} />可复制、下载和保存到当前酒店</li>
                </ul>
              </div>
            ) : (
              <>
                <div className="result-head">
                  <div>
                    <span>RESULT</span>
                    <h2>识别结果</h2>
                  </div>
                  <div className="result-actions">
                    {originalImage && (
                      <button
                        type="button"
                        className="icon-button"
                        onClick={rotateImage}
                        title="旋转并重新识别"
                        aria-label="旋转并重新识别"
                        disabled={busy}
                      >
                        <RotateCw size={18} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="icon-button"
                      onClick={copyText}
                      title="复制全部文字"
                      aria-label="复制全部文字"
                    >
                      <Copy size={18} />
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      onClick={() => downloadText()}
                      title="下载 TXT"
                      aria-label="下载 TXT"
                    >
                      <Download size={18} />
                    </button>
                  </div>
                </div>

                <div className="result-meta">
                  <span className={activeScan.mrzValid ? "status-ok" : "status-warn"}>
                    {activeScan.mrzValid ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}
                    {activeScan.mrzValid
                      ? `机读码 ${activeScan.mrzScore}/5 项通过`
                      : activeScan.mrzScore > 0
                        ? `机读码 ${activeScan.mrzScore}/5 项通过`
                        : "机读码需人工核对"}
                  </span>
                  <span className="confidence-pill">OCR {Math.round(activeScan.ocrConfidence)}%</span>
                  <span className="edit-note"><PencilLine size={14} />字段可直接修改</span>
                </div>

                {hasNoRecognizedFields && (
                  <div className="recognition-warning">
                    <AlertTriangle size={17} />
                    <span>未读到机读码，请旋转图片重试，或根据下方 OCR 全文手动补充字段。</span>
                  </div>
                )}
                {activeScan.mrzValid && (
                  <div className="mrz-review-note">
                    <ShieldCheck size={16} />
                    <span>校验位不包含姓名，保存前请对照证件核对姓和名。</span>
                  </div>
                )}

                <div className="passport-form">
                  <Field label="证件类型" name="documentType" value={activeScan.fields.documentType} onChange={updateField} />
                  <Field label="签发国家/地区" name="issuingCountry" value={activeScan.fields.issuingCountry} onChange={updateField} />
                  <Field label="护照号码" name="passportNumber" value={activeScan.fields.passportNumber} onChange={updateField} />
                  <Field label="国籍" name="nationality" value={activeScan.fields.nationality} onChange={updateField} />
                  <Field label="姓" name="surname" value={activeScan.fields.surname} onChange={updateField} />
                  <Field label="名" name="givenNames" value={activeScan.fields.givenNames} onChange={updateField} />
                  <Field label="完整姓名" name="fullName" value={activeScan.fields.fullName} onChange={updateField} wide />
                  <Field label="中文姓" name="chineseSurname" value={activeScan.fields.chineseSurname || ""} onChange={updateField} />
                  <Field label="中文名" name="chineseGivenNames" value={activeScan.fields.chineseGivenNames || ""} onChange={updateField} />
                  <Field label="性别" name="sex" value={activeScan.fields.sex} onChange={updateField} />
                  <Field label="个人号码" name="personalNumber" value={activeScan.fields.personalNumber} onChange={updateField} />
                  <Field label="出生日期" name="birthDate" value={activeScan.fields.birthDate} onChange={updateField} type="date" />
                  <Field label="有效期至" name="expiryDate" value={activeScan.fields.expiryDate} onChange={updateField} type="date" />
                </div>

                <details className="text-output" open={!activeScan.mrzValid}>
                  <summary>
                    <span>机读码</span>
                    <b>{activeScan.mrzText ? "OCR-B" : "未识别"}</b>
                  </summary>
                  <pre>{activeScan.mrzText || "未读取到护照机读码"}</pre>
                </details>

                <label className="raw-output">
                  <span>页面原始 OCR（请校对）</span>
                  <textarea
                    value={activeScan.rawText}
                    onChange={(event) => updateRawText(event.target.value)}
                    rows={7}
                    placeholder="护照资料页上的完整识别文字"
                  />
                </label>

                <div className="result-footer">
                  {activeScan.id && (
                    <button type="button" className="danger-button" onClick={() => deleteScan(activeScan)}>
                      <Trash2 size={16} />
                      删除
                    </button>
                  )}
                  <button type="button" className="save-button" onClick={saveScan} disabled={saving}>
                    {saving ? <RefreshCw className="spin" size={17} /> : <Save size={17} />}
                    {saving ? "正在保存" : activeScan.id ? "保存修改" : `保存到${selectedHotel?.shortName || "酒店"}`}
                  </button>
                </div>
              </>
            )}
          </section>
        </main>
      ) : (
        <main className="workspace history-workspace">
          <div className="history-heading">
            <div>
              <span>ARCHIVE</span>
              <h1>{selectedHotel?.name}护照文字记录</h1>
              <p>
                {demoMode
                  ? "本机模式：扫描记录仅保存在当前浏览器"
                  : "与库房系统共用酒店权限和数据库"}
              </p>
            </div>
            <label className="history-search">
              <Search size={17} />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="姓名、护照号、国籍"
              />
            </label>
          </div>

          {recordsLoading ? (
            <div className="history-empty"><RefreshCw className="spin" size={25} />正在读取记录</div>
          ) : filteredRecords.length === 0 ? (
            <div className="history-empty">
              <FileText size={28} />
              <strong>{search ? "没有匹配记录" : "还没有保存的护照记录"}</strong>
              <span>{search ? "换一个关键词再试" : "扫描并复核后保存，文字会出现在这里。"}</span>
            </div>
          ) : (
            <div className="history-list">
              {filteredRecords.map((record) => (
                <article key={record.id} className="history-item">
                  <button
                    type="button"
                    className="history-open"
                    onClick={() => {
                      setActiveScan(record);
                      setOriginalImage(null);
                      setView("scan");
                    }}
                  >
                    <span className="history-avatar">
                      {(record.fields.surname || record.fields.fullName || "?").slice(0, 1).toUpperCase()}
                    </span>
                    <div className="history-person">
                      <strong>{record.fields.fullName || "未填写姓名"}</strong>
                      <span>
                        {record.fields.passportNumber || "无护照号"} · {countryLabel(record.fields.nationality) || "国籍未知"}
                      </span>
                    </div>
                    <div className="history-dates">
                      <span>有效期至</span>
                      <b>{record.fields.expiryDate || "—"}</b>
                    </div>
                    <div className="history-state">
                      {record.mrzValid ? (
                        <><CheckCircle2 size={16} />校验通过</>
                      ) : (
                        <><AlertTriangle size={16} />人工复核</>
                      )}
                      <span>{dateText(record.createdAt || "")}</span>
                    </div>
                    <ChevronRight size={18} />
                  </button>
                  <button
                    type="button"
                    className="history-download"
                    onClick={() => downloadText(record)}
                    title="下载 TXT"
                    aria-label="下载 TXT"
                  >
                    <Download size={17} />
                  </button>
                </article>
              ))}
            </div>
          )}
        </main>
      )}

      {notice && (
        <div className="toast" role="status">
          <CheckCircle2 size={17} />
          {notice}
        </div>
      )}
    </div>
  );
}
