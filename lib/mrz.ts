import type { MrzChecks, ParsedMrz, PassportFields } from "@/lib/passport-types";

const DIGIT_REPAIRS: Record<string, string> = {
  O: "0",
  Q: "0",
  D: "0",
  I: "1",
  L: "1",
  Z: "2",
  S: "5",
  B: "8",
};

const LETTER_REPAIRS: Record<string, string> = {
  "0": "O",
  "1": "I",
  "2": "Z",
  "5": "S",
  "8": "B",
};

const OPTICAL_AMBIGUITIES: Record<string, string[]> = {
  "0": ["O", "D", "Q"],
  O: ["0"],
  D: ["0"],
  Q: ["0"],
  "1": ["I", "L"],
  I: ["1"],
  L: ["1"],
  "2": ["Z"],
  Z: ["2", "7"],
  "5": ["S"],
  S: ["5"],
  "6": ["G"],
  G: ["6"],
  "7": ["Z", "T"],
  T: ["7"],
  "8": ["B"],
  B: ["8"],
};

const COUNTRY_NAMES: Record<string, string> = {
  AUS: "澳大利亚",
  CAN: "加拿大",
  CHN: "中国",
  DEU: "德国",
  ESP: "西班牙",
  FRA: "法国",
  GBR: "英国",
  HKG: "中国香港",
  IND: "印度",
  ITA: "意大利",
  JPN: "日本",
  KOR: "韩国",
  MAC: "中国澳门",
  MYS: "马来西亚",
  NLD: "荷兰",
  NZL: "新西兰",
  RUS: "俄罗斯",
  SGP: "新加坡",
  THA: "泰国",
  TWN: "中国台湾",
  USA: "美国",
};

const MRZ_LENGTH_MISMATCH_PENALTY = 24;

function charValue(character: string) {
  if (character >= "0" && character <= "9") return Number(character);
  if (character >= "A" && character <= "Z") return character.charCodeAt(0) - 55;
  return 0;
}

export function calculateMrzCheckDigit(value: string) {
  let total = 0;
  const weights = [7, 3, 1];
  for (let index = 0; index < value.length; index += 1) {
    total += charValue(value[index]) * weights[index % 3];
  }
  return String(total % 10);
}

function repairDigit(character: string) {
  if (character >= "0" && character <= "9") return character;
  return DIGIT_REPAIRS[character] || "0";
}

function repairLetter(character: string) {
  if (character >= "A" && character <= "Z") return character;
  return LETTER_REPAIRS[character] || "<";
}

function normalizeLine1(line: string) {
  return Array.from(line)
    .map((character, index) => {
      if (character === "<") return character;
      if (index < 5) return repairLetter(character);
      return repairLetter(character);
    })
    .join("");
}

function normalizeLine2(line: string) {
  const characters = Array.from(line);
  const digitPositions = new Set([9, 13, 14, 15, 16, 17, 18, 19, 21, 22, 23, 24, 25, 26, 27, 42, 43]);
  const letterPositions = new Set([10, 11, 12]);

  const normalized = characters
    .map((character, index) => {
      if (character === "<") return character;
      if (digitPositions.has(index)) return repairDigit(character);
      if (letterPositions.has(index)) return repairLetter(character);
      return character;
    })
    .join("");

  const passportNumber = repairForCheck(
    normalized.slice(0, 9),
    normalized[9],
    OPTICAL_AMBIGUITIES,
  );
  const personalNumber = repairForCheck(
    normalized.slice(28, 42),
    normalized[42],
    OPTICAL_AMBIGUITIES,
  );

  return `${passportNumber}${normalized.slice(9, 28)}${personalNumber}${normalized.slice(42)}`;
}

function repairForCheck(
  value: string,
  target: string,
  alternatives: Record<string, string[]>,
) {
  if (!/^\d$/.test(target)) return value;
  const weights = [7, 3, 1];
  type State = { cost: number; text: string };
  let states = new Map<number, State>([[0, { cost: 0, text: "" }]]);

  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    const choices = [character, ...(alternatives[character] || [])];
    const nextStates = new Map<number, State>();

    for (const [remainder, state] of states) {
      for (let choiceIndex = 0; choiceIndex < choices.length; choiceIndex += 1) {
        const choice = choices[choiceIndex];
        const nextRemainder =
          (remainder + charValue(choice) * weights[index % 3]) % 10;
        const candidate: State = {
          cost: state.cost + (choiceIndex === 0 ? 0 : 1),
          text: state.text + choice,
        };
        const existing = nextStates.get(nextRemainder);
        if (
          !existing ||
          candidate.cost < existing.cost ||
          (candidate.cost === existing.cost && candidate.text < existing.text)
        ) {
          nextStates.set(nextRemainder, candidate);
        }
      }
    }
    states = nextStates;
  }

  return states.get(Number(target))?.text || value;
}

function removeCharacters(value: string, remaining: number) {
  if (remaining === 0) return [value];
  if (remaining > 2 || remaining >= value.length) return [];
  const characters = Array.from(value);
  const result = new Set<string>();
  const removed = new Set<number>();
  const visit = (start: number, charactersToRemove: number) => {
    if (charactersToRemove === 0) {
      result.add(characters.filter((_, index) => !removed.has(index)).join(""));
      return;
    }
    for (let index = start; index <= characters.length - charactersToRemove; index += 1) {
      removed.add(index);
      visit(index + 1, charactersToRemove - 1);
      removed.delete(index);
    }
  };
  visit(0, remaining);
  return [...result];
}

function candidates(line: string, length: number, allowPadding = false) {
  const compact = line.toUpperCase().replace(/[^A-Z0-9<]/g, "");
  const difference = length - compact.length;

  if (difference === 0) return [compact];
  if (compact.length < length) {
    if (allowPadding && compact.length >= 15) return [compact.padEnd(length, "<")];
    if (difference === 1) {
      return Array.from({ length: length }, (_, index) =>
        `${compact.slice(0, index)}<${compact.slice(index)}`,
      );
    }
    return [];
  }

  const overflow = compact.length - length;
  if (overflow <= 2) {
    const shortened = removeCharacters(compact, overflow);
    return allowPadding ? shortened : shortened.filter((candidate) => candidate.length === length);
  }

  const result: string[] = [];
  for (let start = 0; start <= Math.min(compact.length - length, 4); start += 1) {
    result.push(compact.slice(start, start + length));
  }
  return result;
}

function line1Score(line: string) {
  let score = 0;
  if (/^[PACI]/.test(line)) score += 8;
  if (line.includes("<<")) score += 8;
  if (/^[A-Z<]{5}/.test(line)) score += 2;
  if (/^[A-Z<]+$/.test(line)) score += 2;
  if (line.slice(5).includes("<<<")) score += 1;
  return score;
}

function line2Score(line: string) {
  let score = 0;
  if (/^[A-Z0-9<]{9}/.test(line)) score += 2;
  if (/^[0-9]$/.test(line[9] || "")) score += 1;
  if (/^[A-Z]{3}$/.test(line.slice(10, 13))) score += 3;
  if (/^\d{6}$/.test(line.slice(13, 19))) score += 4;
  if (/^[0-9]$/.test(line[19] || "")) score += 1;
  if (/^[MFX<]$/.test(line[20] || "")) score += 2;
  if (/^\d{6}$/.test(line.slice(21, 27))) score += 4;
  if (/^[0-9]$/.test(line[27] || "")) score += 1;
  if (/^[0-9]$/.test(line[42] || "")) score += 1;
  if (/^[0-9]$/.test(line[43] || "")) score += 1;
  return score;
}

function normalizedLine1Score(line: string) {
  return line1Score(normalizeLine1(line));
}

function getMrzChecks(line2: string): MrzChecks {
  return {
    passportNumber: checkMatches(line2.slice(0, 9), line2[9]),
    birthDate: checkMatches(line2.slice(13, 19), line2[19]),
    expiryDate: checkMatches(line2.slice(21, 27), line2[27]),
    personalNumber: checkMatches(line2.slice(28, 42), line2[42]),
    composite: checkMatches(
      `${line2.slice(0, 10)}${line2.slice(13, 20)}${line2.slice(21, 43)}`,
      line2[43],
    ),
  };
}

function normalizedLine2Score(line: string) {
  const normalized = normalizeLine2(line);
  const validChecks = Object.values(getMrzChecks(normalized)).filter(Boolean).length;
  let opticalRepairCost = 0;
  for (let index = 0; index < Math.min(line.length, normalized.length); index += 1) {
    if (
      line[index] !== normalized[index] &&
      OPTICAL_AMBIGUITIES[line[index]]?.includes(normalized[index])
    ) {
      opticalRepairCost += 1;
    }
  }
  return line2Score(normalized) + validChecks * 30 - opticalRepairCost * 8;
}

function bestWindow(
  line: string,
  length: number,
  score: (value: string) => number,
  allowPadding = false,
  penalizeLength = false,
) {
  const windows = candidates(line, length, allowPadding);
  if (!windows.length) return "";
  const compactLength = line.toUpperCase().replace(/[^A-Z0-9<]/g, "").length;
  const lengthPenalty =
    penalizeLength && compactLength !== length
      ? MRZ_LENGTH_MISMATCH_PENALTY * Math.abs(compactLength - length)
      : 0;
  return windows
    .sort((left, right) => score(right) - score(left))
    .map((value) => ({ value, score: score(value) - lengthPenalty }))
    .sort((left, right) => right.score - left.score)[0].value;
}

export function extractMrzLines(text: string) {
  const rawLines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  let best: { left: string; right: string; score: number } | null = null;
  for (let leftIndex = 0; leftIndex < rawLines.length; leftIndex += 1) {
    const left = bestWindow(rawLines[leftIndex], 44, normalizedLine1Score, true);
    if (!left || normalizedLine1Score(left) < 10) continue;

    for (let rightIndex = leftIndex + 1; rightIndex < Math.min(rawLines.length, leftIndex + 4); rightIndex += 1) {
      const right = bestWindow(rawLines[rightIndex], 44, normalizedLine2Score, false, true);
      if (!right || normalizedLine2Score(right) < 12) continue;
      const rightLinePenalty =
        rawLines[rightIndex].toUpperCase().replace(/[^A-Z0-9<]/g, "").length === 44
          ? 0
          : MRZ_LENGTH_MISMATCH_PENALTY;
      const score = normalizedLine1Score(left) + normalizedLine2Score(right) - rightLinePenalty;
      if (!best || score > best.score) {
        best = { left, right, score };
      }
    }
  }

  return best ? { line1: normalizeLine1(best.left), line2: normalizeLine2(best.right) } : null;
}

function parseMrzDate(value: string, kind: "birth" | "expiry") {
  if (!/^\d{6}$/.test(value)) return "";
  const yearPart = Number(value.slice(0, 2));
  const month = Number(value.slice(2, 4));
  const day = Number(value.slice(4, 6));
  const currentYear = new Date().getFullYear();
  const currentYearPart = currentYear % 100;

  let year: number;
  if (kind === "birth") {
    year = yearPart > currentYearPart + 1 ? 1900 + yearPart : 2000 + yearPart;
  } else {
    year = yearPart < currentYearPart - 20 ? 2100 + yearPart : 2000 + yearPart;
  }

  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return "";
  }
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function checkMatches(value: string, checkCharacter: string) {
  if (/^<+$/.test(value) && (checkCharacter === "<" || checkCharacter === "0")) return true;
  return calculateMrzCheckDigit(value) === checkCharacter;
}

export function countryLabel(code: string) {
  if (!code) return "";
  return COUNTRY_NAMES[code] ? `${COUNTRY_NAMES[code]} (${code})` : code;
}

export function parseMrz(text: string): ParsedMrz | null {
  const lines = extractMrzLines(text);
  if (!lines) return null;

  const { line1, line2 } = lines;
  const namePart = line1.slice(5).replace(/<+$/g, "");
  const separator = namePart.indexOf("<<");
  const rawSurname = separator >= 0 ? namePart.slice(0, separator) : namePart;
  const rawGivenNames = separator >= 0 ? namePart.slice(separator + 2) : "";
  const surname = rawSurname.replace(/<+/g, " ").trim();
  const givenNames = rawGivenNames.replace(/<+/g, " ").trim();
  const passportNumber = line2.slice(0, 9).replace(/<+$/g, "");
  const personalNumber = line2.slice(28, 42).replace(/<+$/g, "");

  const checks = getMrzChecks(line2);

  const fields: PassportFields = {
    documentType: line1.slice(0, 2).replace(/</g, ""),
    issuingCountry: line1.slice(2, 5),
    passportNumber,
    nationality: line2.slice(10, 13),
    surname,
    givenNames,
    fullName: [givenNames, surname].filter(Boolean).join(" "),
    sex: line2[20] === "<" ? "未注明" : line2[20],
    birthDate: parseMrzDate(line2.slice(13, 19), "birth"),
    expiryDate: parseMrzDate(line2.slice(21, 27), "expiry"),
    personalNumber,
  };

  const score = Object.values(checks).filter(Boolean).length;
  return {
    fields,
    mrzText: `${line1}\n${line2}`,
    valid: score === 5,
    score,
    checks,
  };
}
