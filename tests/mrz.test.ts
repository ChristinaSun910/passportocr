import assert from "node:assert/strict";
import test from "node:test";
import { calculateMrzCheckDigit, parseMrz } from "../lib/mrz";

const SPECIMEN = [
  "P<UTOERIKSSON<<ANNA<MARIA",
  "L898902C36UTO7408122F1204159ZE184226B<<<<<10",
].join("\n");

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
