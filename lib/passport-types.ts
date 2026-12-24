export type HotelOption = {
  id: number;
  name: string;
  shortName: string;
  color: string;
};

export type PassportFields = {
  documentType: string;
  issuingCountry: string;
  passportNumber: string;
  nationality: string;
  surname: string;
  givenNames: string;
  fullName: string;
  sex: string;
  birthDate: string;
  expiryDate: string;
  personalNumber: string;
  chineseSurname: string;
  chineseGivenNames: string;
};

export type MrzChecks = {
  passportNumber: boolean;
  birthDate: boolean;
  expiryDate: boolean;
  personalNumber: boolean;
  composite: boolean;
};

export type ParsedMrz = {
  fields: PassportFields;
  mrzText: string;
  valid: boolean;
  score: number;
  checks: MrzChecks;
};

export type PassportScan = {
  id?: string;
  hotelId: number;
  fields: PassportFields;
  rawText: string;
  mrzText: string;
  mrzValid: boolean;
  mrzScore: number;
  checks: MrzChecks;
  ocrConfidence: number;
  source: "camera" | "file";
  createdAt?: string;
  createdBy?: string;
};

export type PassportScanRow = {
  id: string;
  hotel_id: number;
  document_type: string;
  issuing_country: string;
  passport_number: string;
  nationality: string;
  surname: string;
  given_names: string;
  full_name: string;
  sex: string;
  birth_date: string | null;
  expiry_date: string | null;
  personal_number: string;
  chinese_surname: string;
  chinese_given_names: string;
  raw_text: string;
  mrz_text: string;
  mrz_valid: boolean;
  mrz_score: number;
  checks: MrzChecks;
  ocr_confidence: number;
  source: "camera" | "file";
  created_by: string;
  created_at: string;
  updated_at: string;
};

export function emptyPassportFields(): PassportFields {
  return {
    documentType: "",
    issuingCountry: "",
    passportNumber: "",
    nationality: "",
    surname: "",
    givenNames: "",
    fullName: "",
    sex: "",
    birthDate: "",
    expiryDate: "",
    personalNumber: "",
    chineseSurname: "",
    chineseGivenNames: "",
  };
}

export function rowToPassportScan(row: PassportScanRow): PassportScan {
  return {
    id: row.id,
    hotelId: row.hotel_id,
    fields: {
      documentType: row.document_type || "",
      issuingCountry: row.issuing_country || "",
      passportNumber: row.passport_number || "",
      nationality: row.nationality || "",
      surname: row.surname || "",
      givenNames: row.given_names || "",
      fullName: row.full_name || "",
      sex: row.sex || "",
      birthDate: row.birth_date || "",
      expiryDate: row.expiry_date || "",
      personalNumber: row.personal_number || "",
      chineseSurname: row.chinese_surname || "",
      chineseGivenNames: row.chinese_given_names || "",
    },
    rawText: row.raw_text || "",
    mrzText: row.mrz_text || "",
    mrzValid: Boolean(row.mrz_valid),
    mrzScore: row.mrz_score || 0,
    checks: row.checks || {
      passportNumber: false,
      birthDate: false,
      expiryDate: false,
      personalNumber: false,
      composite: false,
    },
    ocrConfidence: row.ocr_confidence || 0,
    source: row.source,
    createdAt: row.created_at,
    createdBy: row.created_by,
  };
}
