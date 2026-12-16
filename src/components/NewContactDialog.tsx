import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState, type FormEvent } from "react";
import { saveHabenContact } from "../server/functions/contacts.ts";
import { parseContactAddress } from "../lib/contact-address.ts";
import { errorMessage } from "../lib/format.ts";
import { Field } from "./Field.tsx";
import { Icon } from "./Icon.tsx";
import { FormDialog } from "./pms/FormDialog.tsx";

export function NewContactDialog({
  name,
  onSaved,
  onClose,
}: {
  rolle: "kunde" | "lieferant";
  name: string | null;
  onSaved: (saved: Awaited<ReturnType<typeof saveHabenContact>>) => void;
  onPickExisting: (id: string) => void;
  onClose: () => void;
}) {
  const save = useServerFn(saveHabenContact);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [addressText, setAddressText] = useState("");
  const [draft, setDraft] = useState(() => ({ name: name ?? "", email: "", strasse: "", plz: "", ort: "", land: "DE" }));

  useEffect(() => {
    if (name === null) return;
    setError(null);
    setAddressText("");
    setDraft({ name, email: "", strasse: "", plz: "", ort: "", land: "DE" });
  }, [name]);

  function applyAddressText(nextText: string) {
    const parsed = parseContactAddress(nextText);
    setAddressText(nextText);
    setDraft((current) => ({ ...current, ...parsed }));
  }

  async function pasteAddress() {
    setError(null);
    try {
      if (!navigator.clipboard?.readText) throw new Error("clipboard unavailable");
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setError("Die Zwischenablage ist leer.");
        return;
      }
      applyAddressText(text);
    } catch {
      setError("Die Zwischenablage konnte nicht gelesen werden. Bitte in das Anschrift-Feld klicken und Strg+V verwenden.");
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const saved = await save({ data: {
        name: draft.name,
        email: draft.email,
        strasse: draft.strasse,
        plz: draft.plz,
        ort: draft.ort,
        land: draft.land || "DE",
      } });
      onSaved(saved);
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <FormDialog open={name !== null} title="Neuen Kunden in Haben anlegen" onClose={onClose}>
      <form className="card contact-form" onSubmit={submit}>
        <Field label="Anschrift einfügen" hint="1. Zeile: Firmenname · 2. Zeile: Straße · 3. Zeile: PLZ und Ort">
          {(control) => (
            <textarea
              {...control}
              value={addressText}
              rows={3}
              placeholder={"Musterfirma GmbH\nMusterstraße 1\n12345 Musterstadt"}
              autoFocus
              onChange={(event) => applyAddressText(event.target.value)}
            />
          )}
        </Field>
        <div className="actions contact-address-actions">
          <button type="button" className="btn btn-icon btn-sm" aria-label="Aus Zwischenablage einfügen" title="Einfügen" disabled={busy} onClick={pasteAddress}>
            <Icon name="copy" size={17} />
          </button>
          <button type="button" className="btn btn-icon btn-sm" aria-label="Anschrift leeren" title="Leeren" disabled={busy || (!addressText && !draft.name && !draft.strasse && !draft.plz && !draft.ort)} onClick={() => {
            setError(null);
            applyAddressText("");
          }}>
            <Icon name="close" size={17} />
          </button>
        </div>
        <Field label="Name">{(control) => <input {...control} name="name" value={draft.name} required onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))} />}</Field>
        <Field label="E-Mail">{(control) => <input {...control} name="email" type="email" value={draft.email} onChange={(event) => setDraft((current) => ({ ...current, email: event.target.value }))} />}</Field>
        <Field label="Straße">{(control) => <input {...control} name="strasse" value={draft.strasse} onChange={(event) => setDraft((current) => ({ ...current, strasse: event.target.value }))} />}</Field>
        <div className="form-row">
          <Field label="PLZ">{(control) => <input {...control} name="plz" value={draft.plz} onChange={(event) => setDraft((current) => ({ ...current, plz: event.target.value }))} />}</Field>
          <Field label="Ort">{(control) => <input {...control} name="ort" value={draft.ort} onChange={(event) => setDraft((current) => ({ ...current, ort: event.target.value }))} />}</Field>
          <Field label="Land">{(control) => <input {...control} name="land" value={draft.land} maxLength={2} onChange={(event) => setDraft((current) => ({ ...current, land: event.target.value }))} />}</Field>
        </div>
        {error && <p className="field-error" role="alert">{error}</p>}
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>Abbrechen</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>In Haben anlegen</button>
        </div>
      </form>
    </FormDialog>
  );
}
