"use client";

import { useState, type FormEvent } from "react";
import { api } from "./api";
import { Button, CopyLine } from "./parts";
import { ProfileFields, type ProfileForm } from "./profile-fields";

export function ProfileEditor({ profile, onSaved }: { profile: ProfileForm; onSaved: (profile: ProfileForm) => void }) {
  const [form, setForm] = useState(profile);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { diet, allergens, city, address, budget } = form;
      onSaved(await api<ProfileForm>("PATCH", "/api/profile", { diet, allergens, city, address, budget }));
    } catch (problem) {
      setError((problem as Error).message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className="space-y-5">
      <ProfileFields value={form} onChange={setForm} />
      {error && <p role="alert" className="font-semibold text-danger">{error}</p>}
      <Button type="submit" disabled={busy} className="w-full">{busy ? "Saving…" : "Save"}</Button>
    </form>
  );
}

export function ConnectAssistant() {
  const [setup, setSetup] = useState("");
  const [note, setNote] = useState("");

  async function create() {
    setNote("");
    try {
      const { token } = await api<{ token: string }>("POST", "/api/mcp-token");
      setSetup(JSON.stringify({ mcpServers: { twiggy: { url: `${window.location.origin}/mcp`, headers: { Authorization: `Bearer ${token}` } } } }, null, 2));
    } catch (problem) {
      setNote((problem as Error).message);
    }
  }

  return (
    <div className="space-y-4">
      <p>Order from Cursor, Claude or any other assistant that supports MCP. It follows the same rules as Genie: your diet, your allergies, and no order without your yes.</p>
      <div>
        <p className="mb-1 text-sm font-semibold">Server address</p>
        <CopyLine text={`${typeof window === "undefined" ? "" : window.location.origin}/mcp`} label="Copy the MCP server address" />
      </div>
      {setup ? (
        <>
          <p className="font-semibold">Paste this into your assistant’s MCP settings:</p>
          <pre className="overflow-x-auto rounded-md border-[1.5px] border-ink bg-soft p-3 text-sm">{setup}</pre>
          <p className="text-sm text-muted">The token works like a password for ordering. It is shown only once.</p>
          <Button className="w-full" onClick={() => navigator.clipboard.writeText(setup).then(() => setNote("Copied"), () => setNote("Couldn’t copy. Please select the text."))}>Copy settings</Button>
        </>
      ) : (
        <>
          <p className="text-sm text-muted">Creating a new token switches off the previous one.</p>
          <Button className="w-full" onClick={create}>Create token</Button>
        </>
      )}
      <p role="status" className="text-center font-semibold">{note}</p>
    </div>
  );
}
