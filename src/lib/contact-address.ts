export interface ContactAddressDraft {
  name: string;
  strasse: string;
  plz: string;
  ort: string;
}

export function parseContactAddress(value: string): ContactAddressDraft {
  const lines = value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const place = lines[2] ?? "";
  const separator = place.search(/\s/);
  return {
    name: lines[0] ?? "",
    strasse: lines[1] ?? "",
    plz: separator < 0 ? place : place.slice(0, separator),
    ort: separator < 0 ? "" : place.slice(separator).trim(),
  };
}
