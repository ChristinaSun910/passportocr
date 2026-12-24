import assert from "node:assert/strict";
import test from "node:test";
import { calculateMrzCheckDigit, parseMrz } from "../lib/mrz";

const SPECIMEN = [
  "P<UTOERIKSSON<<ANNA<MARIA",
  "L898902C36UTO7408122F1204159ZE184226B<<<<<10",
].join("\n");

function td3Line1(surname: string, givenNames: string) {
  return `POCHN${surname}<<${givenNames}`.padEnd(44, "<");
}

function td3Line2({
  nationality,
  personalNumber,
}: {
  nationality: string;
  personalNumber: string;
}) {
  const passportNumber = "AB1234567";
  const birthDate = "880910";
  const expiryDate = "350716";
  const personal = personalNumber.padEnd(14, "<");
  const partial =
    passportNumber +
    calculateMrzCheckDigit(passportNumber) +
    nationality +
    birthDate +
    calculateMrzCheckDigit(birthDate) +
    "F" +
    expiryDate +
    calculateMrzCheckDigit(expiryDate) +
    personal +
    calculateMrzCheckDigit(personal);
  return partial + calculateMrzCheckDigit(partial);
}

test("calculates the ICAO check digit", () => {
  assert.equal(calculateMrzCheckDigit("L898902C3"), "6");
  assert.equal(calculateMrzCheckDigit("740812"), "2");
  assert.equal(calculateMrzCheckDigit("120415"), "9");
});

test("parses and validates a TD3 passport MRZ", () => {
  const result = parseMrz(SPECIMEN);
  assert.ok(result);
  assert.equal(result.valid, true);
  assert.equal(result.score, 5);
  assert.equal(result.fields.passportNumber, "L898902C3");
  assert.equal(result.fields.surname, "ERIKSSON");
  assert.equal(result.fields.givenNames, "ANNA MARIA");
  assert.equal(result.fields.birthDate, "1974-08-12");
  assert.equal(result.fields.expiryDate, "2012-04-15");
});

test("recovers common OCR spacing and digit/letter substitutions", () => {
  const noisy = [
    "P<UT0 ERIKSSON<<ANNA<MARIA",
    "L898902C3 6UT0 74O8122F12O4159ZE184226B<<<<<1O",
  ].join("\n");
  const result = parseMrz(noisy);
  assert.ok(result);
  assert.equal(result.valid, true);
  assert.equal(result.fields.issuingCountry, "UTO");
  assert.equal(result.fields.nationality, "UTO");
});

test("repairs optically ambiguous personal-number characters only when checksums agree", () => {
  const noisy = [
    "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<",
    "L898902C36UT07408122F12041597E184226B<<<<<10",
  ].join("\n");
  const result = parseMrz(noisy);
  assert.ok(result);
  assert.equal(result.valid, true);
  assert.equal(result.fields.personalNumber, "ZE184226B");
});

test("prefers an exact OCR line over a checksum-equivalent character deletion", () => {
  const noisy = [
    "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<",
    "L898902C36UTO7408122F1204159ZE184226GB<<<<<10",
    "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<",
    "L898902C36UTO7408122F12041597E184226B<<<<<10",
  ].join("\n");
  const result = parseMrz(noisy);
  assert.ok(result);
  assert.equal(result.valid, true);
  assert.equal(result.fields.passportNumber, "L898902C3");
  assert.equal(result.fields.personalNumber, "ZE184226B");
});

test("corrects an invalid nationality code from the issuing country", () => {
  const result = parseMrz(`${td3Line1("DOE", "ALEX")}\n${td3Line2({
    nationality: "HNB",
    personalNumber: "QWEROOAB<<<<A7",
  })}`);
  assert.ok(result);
  assert.equal(result.fields.nationality, "CHN");
});

test("uses multi-model alignment to recover the protected personal-number field", () => {
  const line1 = td3Line1("DOE", "ALEX");
  const correct = td3Line2({
    nationality: "HNB",
    personalNumber: "QWEROOAB<<<<A7",
  });
  const personalNoise = `QWER0OOAB<<<<A7${correct.slice(42)}`;
  const custom = `I${correct.slice(0, 28)}${personalNoise}`;
  const english = `L${correct}2`;
  const result = parseMrz(`${line1}\n${custom}\n${line1}\n${english}`);
  assert.ok(result);
  assert.equal(result.valid, true);
  assert.equal(result.fields.nationality, "CHN");
  assert.equal(result.fields.personalNumber, "QWEROOAB<<<<A7");
});
