import { useState, type FormEvent } from "react";
import { Icon } from "@/components/icons";
import { Button, Card, Empty, SectionHeading, Skeleton, StatusPill } from "@/components/ui";
import { Input } from "@/components/ui/Input";
import { SectionError } from "@/components/feedback/SectionError";
import { api, errorMessage } from "@/lib/api";
import type { DatabaseSearchResult, Resource, SectionLoadState } from "@/types/dashboard";
import type { PageMetadata } from "@/components/layout/navigation";

export function DatabaseStatus({ selectedPage, resources, state, onLoad, guildId, csrf }: {
  selectedPage: PageMetadata;
  resources: Resource[];
  state: SectionLoadState;
  onLoad: () => void;
  guildId: string;
  csrf: string;
}) {
  const [searchText, setSearchText] = useState("");
  const [searchResults, setSearchResults] = useState<DatabaseSearchResult[]>([]);
  const [searchError, setSearchError] = useState("");
  const [searching, setSearching] = useState(false);
  const [searched, setSearched] = useState(false);

  async function runSearch(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const value = searchText.trim();
    if (!value || searching) return;
    setSearching(true);
    setSearchError("");
    try {
      const params = new URLSearchParams({ q: value, limit: "30" });
      const response = await api<{ results?: DatabaseSearchResult[] }>(
        "/api/guilds/" + encodeURIComponent(guildId) + "/search?" + params.toString(),
        csrf,
      );
      setSearchResults(Array.isArray(response.results) ? response.results : []);
      setSearched(true);
    } catch (error) {
      setSearchError(errorMessage(error));
      setSearchResults([]);
      setSearched(true);
    } finally {
      setSearching(false);
    }
  }

  return (
    <section className="page">
      <SectionHeading eyebrow={selectedPage.eyebrow} title={<>State that <span>survives.</span></>} subtitle={selectedPage.subtitle} actions={<Button onClick={onLoad} disabled={state.loading}>Refresh <Icon name="refresh" size={13} /></Button>} />
      <Card eyebrow="PERSISTED RESOURCES" title="Storage overview">
        {state.error ? <SectionError message={state.error} status={state.errorStatus} onRetry={onLoad} /> : null}
        {!state.loaded && state.loading ? <div className="database-skeleton" role="status" aria-label="Loading persisted resources">{Array.from({ length: 4 }, (_, index) => <div className="database-skeleton-row" key={index}><Skeleton width="23%" height={9} /><Skeleton width="48%" height={9} /><Skeleton width="16%" height={18} radius={99} /></div>)}</div> : resources.length ? (
          <div className="table-scroll"><table><thead><tr><th>RESOURCE</th><th>PURPOSE / DETAILS</th><th>STATE</th></tr></thead><tbody>{resources.map((row, index) => <tr key={(row.name || "resource") + index}><td>{row.name || "—"}</td><td>{row.purpose || "—"}<small>{row.detail || ""}</small></td><td><StatusPill ok={String(row.state || "").toLowerCase() === "available"}>{row.state || "Unknown"}</StatusPill></td></tr>)}</tbody></table></div>
        ) : !state.loaded && state.error ? null : <Empty>No persistence resource metadata was reported.</Empty>}
      </Card>

      <Card eyebrow="FULL-TEXT SEARCH" title="Search guild content">
        <form className="database-search-form" onSubmit={runSearch}>
          <Input
            id="database-content-search"
            label="Archive, media, Workshop and community"
            placeholder="Enter titles, notes or descriptions"
            value={searchText}
            onChange={event => setSearchText(event.target.value)}
            maxLength={160}
            autoComplete="off"
          />
          <Button tone="primary" type="submit" disabled={searching || !searchText.trim()}>
            {searching ? "Searching…" : "Search"}
          </Button>
        </form>
        {searchError ? <p className="form-error" role="alert">{searchError}</p> : null}
        {searched && !searchError && searchResults.length === 0 ? <Empty>No matching content was found in this server.</Empty> : null}
        {searchResults.length ? (
          <div className="database-search-results" aria-live="polite">
            {searchResults.map(result => (
              <article className="database-search-result" key={result.document_id}>
                <div className="database-search-result-meta">
                  <span>{result.kind}</span>
                </div>
                <strong>{result.title}</strong>
                <p>{result.snippet}</p>
              </article>
            ))}
          </div>
        ) : null}
      </Card>
    </section>
  );
}
