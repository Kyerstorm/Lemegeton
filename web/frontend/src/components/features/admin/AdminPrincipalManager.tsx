"use client";

import { useState, type FormEvent } from "react";
import { api, errorMessage } from "@/lib/api";
import { Badge, Button, Card } from "@/components/ui";

export interface AdminPrincipal {
  discord_id: string;
  username: string;
  added_by: string;
  created_at: string | Date;
}

export interface AdminPrincipals {
  developers: AdminPrincipal[];
  administrators: AdminPrincipal[];
}

export function AdminPrincipalManager({
  csrf,
  actorId,
  principals,
  canManageDevelopers,
  onChanged,
}: {
  csrf: string;
  actorId: string;
  principals: AdminPrincipals;
  canManageDevelopers: boolean;
  onChanged: () => void;
}) {
  const [userId, setUserId] = useState("");
  const [role, setRole] = useState<"developer" | "administrator">(canManageDevelopers ? "developer" : "administrator");
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const addPrincipal = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busyId || !/^\d{17,20}$/.test(userId.trim())) return;
    setBusyId("add");
    setError("");
    setNotice("");
    try {
      await api("/api/admin/principals", csrf, {
        method: "POST",
        body: JSON.stringify({ user_id: userId.trim(), role }),
      });
      setUserId("");
      setNotice("The account was added to the registry.");
      onChanged();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusyId("");
    }
  };

  const removePrincipal = async (principal: AdminPrincipal, principalRole: "developer" | "administrator") => {
    if (busyId || !window.confirm("Remove " + principal.username + " from the " + principalRole + " registry?")) return;
    setBusyId(principal.discord_id);
    setError("");
    setNotice("");
    try {
      await api("/api/admin/principals", csrf, {
        method: "DELETE",
        body: JSON.stringify({ user_id: principal.discord_id, role: principalRole }),
      });
      setNotice(principal.username + " was removed.");
      onChanged();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusyId("");
    }
  };

  const renderRegistry = (label: string, items: AdminPrincipal[], principalRole: "developer" | "administrator") => (
    <Card eyebrow="GLOBAL ACCESS REGISTRY" title={label}>
      {items.length ? (
        <div className="divide-y divide-border">
          {items.map(principal => (
            <div className="flex flex-wrap items-center justify-between gap-3 py-3" key={principal.discord_id}>
              <div className="min-w-0">
                <strong className="block truncate text-sm">{principal.username || "Discord account"}</strong>
                <span className="font-mono text-xs text-muted">{principal.discord_id}</span>
              </div>
              {principal.discord_id === actorId ? (
                <Badge tone="neutral">Current account</Badge>
              ) : (
                <Button
                  tone="secondary"
                  disabled={Boolean(busyId)}
                  onClick={() => void removePrincipal(principal, principalRole)}
                >
                  {busyId === principal.discord_id ? "Removing…" : "Remove"}
                </Button>
              )}
            </div>
          ))}
        </div>
      ) : (
        <p className="py-4 text-sm text-muted">No accounts are registered in this role.</p>
      )}
    </Card>
  );

  return (
    <section className="space-y-5">
      <Card eyebrow="OWNER / DEVELOPER ACCESS" title="Add a global principal">
        <form className="grid gap-3 md:grid-cols-[minmax(0,1fr)_220px_auto]" onSubmit={addPrincipal}>
          <label className="space-y-2 text-sm">
            <span className="block text-muted">Discord account ID</span>
            <input
              className="w-full rounded-xl border border-border bg-background px-3 py-3 font-mono text-sm text-foreground"
              inputMode="numeric"
              autoComplete="off"
              value={userId}
              onChange={event => setUserId(event.target.value.replace(/\D/g, "").slice(0, 20))}
              placeholder="17–20 digit account ID"
              minLength={17}
              maxLength={20}
              required
            />
          </label>
          <label className="space-y-2 text-sm">
            <span className="block text-muted">Role to grant</span>
            <select
              className="w-full rounded-xl border border-border bg-background px-3 py-3 text-foreground"
              value={role}
              onChange={event => setRole(event.target.value as "developer" | "administrator")}
            >
              {canManageDevelopers ? <option value="developer">Developer</option> : null}
              <option value="administrator">Administrator</option>
            </select>
          </label>
          <div className="flex items-end">
            <Button tone="primary" type="submit" disabled={busyId === "add" || !/^\d{17,20}$/.test(userId.trim())}>
              {busyId === "add" ? "Adding…" : "Add principal"}
            </Button>
          </div>
        </form>
        <p className="mt-3 text-xs text-muted">
          {canManageDevelopers
            ? "Only the configured owner can grant or revoke developer access. Developers can manage administrator access."
            : "Developer access is reserved for the configured owner. You can manage administrators."}
        </p>
        {error ? <p className="mt-4 rounded-lg border border-danger/40 bg-danger/10 p-3 text-sm" role="alert">{error}</p> : null}
        {notice ? <p className="mt-4 text-sm text-muted" role="status">{notice}</p> : null}
      </Card>
      <div className="grid gap-5 xl:grid-cols-2">
        {canManageDevelopers
          ? renderRegistry("Developers", principals.developers, "developer")
          : null}
        {renderRegistry("Administrators", principals.administrators, "administrator")}
      </div>
    </section>
  );
}
