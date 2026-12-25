"use client";

import { useCallback, useRef, useState } from "react";
import { api, errorMessage } from "../../lib/api";
import type { AtlasGraphNode, AtlasResponse } from "../../types/dashboard";
import type { MutableRefObject } from "react";

interface DashboardAtlasOptions {
  guildId: string;
  csrf: string;
  activeGuildIdRef: MutableRefObject<string>;
  pushToast: (message: string, error?: boolean) => void;
}

export function useDashboardAtlas({ guildId, csrf, activeGuildIdRef, pushToast }: DashboardAtlasOptions) {
  const [atlasTitle, setAtlasTitle] = useState("");
  const [atlasCategory, setAtlasCategory] = useState("ANIME");
  const [atlasResult, setAtlasResult] = useState<AtlasResponse | null>(null);
  const [atlasLoading, setAtlasLoading] = useState(false);
  const [atlasError, setAtlasError] = useState("");
  const [atlasCategoryFilter, setAtlasCategoryFilter] = useState("All");
  const [atlasSourceFilter, setAtlasSourceFilter] = useState("All");
  const [atlasProviderFilter, setAtlasProviderFilter] = useState("All");
  const [atlasProviderIdFilter, setAtlasProviderIdFilter] = useState("");
  const [atlasRelationshipFilter, setAtlasRelationshipFilter] = useState("All");
  const [atlasEvidenceFilter, setAtlasEvidenceFilter] = useState("");
  const [atlasPathTarget, setAtlasPathTarget] = useState("");
  const [atlasExportBusy, setAtlasExportBusy] = useState("");
  const [atlasZoom, setAtlasZoom] = useState(100);
  const atlasRequestGeneration = useRef(0);
  const invalidateAtlasRequest = useCallback(() => {
    atlasRequestGeneration.current += 1;
  }, []);
  const resetAtlas = useCallback(() => {
    invalidateAtlasRequest();
    setAtlasResult(null);
    setAtlasError("");
    setAtlasLoading(false);
  }, [invalidateAtlasRequest]);

  const atlasRootId = atlasResult?.graph?.rootId ?? "root";
  const atlasGraphNodes: AtlasGraphNode[] = atlasResult
    ? atlasResult.graph?.nodes ?? [
        { id: atlasRootId, ...atlasResult.root, depth: 0 },
        ...atlasResult.relationships.map((item, index) => ({
          id: "direct-" + index, title: item.title, category: item.category, url: item.url,
          depth: 1, sourceKind: item.sourceKind, sourceLabel: item.source, relationType: item.relationType,
          provider: item.provider, providerId: item.providerId,
        })),
      ]
    : [];
  const atlasCategories = Array.from(new Set(atlasGraphNodes.filter(item => item.depth > 0).map(item => item.category))).sort();
  const atlasProviders = Array.from(new Set(atlasGraphNodes.map(item => item.provider).filter((value): value is string => Boolean(value)))).sort();
  const atlasCandidateNodes = atlasGraphNodes.filter(item =>
    item.depth > 0
    && (atlasCategoryFilter === "All" || item.category === atlasCategoryFilter)
    && (atlasProviderFilter === "All" || item.provider === atlasProviderFilter),
  );
  const atlasCandidateIds = new Set([atlasRootId, ...atlasCandidateNodes.map(item => item.id)]);
  const atlasVisibleEdges = (atlasResult?.graph?.edges ?? (atlasResult?.relationships ?? []).map((item, index) => ({
    from: atlasRootId, to: "direct-" + index, relationType: item.relationType, sourceLabel: item.source, sourceKind: item.sourceKind,
    evidence: item.evidence,
  }))).filter(edge => {
    const from = atlasGraphNodes.find(node => node.id === edge.from);
    const to = atlasGraphNodes.find(node => node.id === edge.to);
    const evidenceQuery = atlasEvidenceFilter.trim().toLocaleLowerCase("en-US");
    return (atlasSourceFilter === "All" || edge.sourceKind === atlasSourceFilter)
      && (atlasRelationshipFilter === "All" || edge.relationType.toLocaleLowerCase("en-US").includes(atlasRelationshipFilter.toLocaleLowerCase("en-US")))
      && (!evidenceQuery || (edge.evidence ?? "").toLocaleLowerCase("en-US").includes(evidenceQuery))
      && (atlasProviderFilter === "All" || from?.provider === atlasProviderFilter || to?.provider === atlasProviderFilter)
      && (!atlasProviderIdFilter.trim() || from?.providerId === atlasProviderIdFilter.trim() || to?.providerId === atlasProviderIdFilter.trim())
      && atlasCandidateIds.has(edge.from) && atlasCandidateIds.has(edge.to);
  });
  const atlasConnectedIds = new Set([atlasRootId]);
  for (const edge of atlasVisibleEdges) { atlasConnectedIds.add(edge.from); atlasConnectedIds.add(edge.to); }
  const atlasVisibleNodes = atlasCandidateNodes.filter(item => atlasConnectedIds.has(item.id));
  const atlasNodePositions = new Map<string, { x: number; y: number }>([[atlasRootId, { x: 50, y: 50 }]]);
  for (const depth of [1, 2, 3]) {
    const group = atlasVisibleNodes.filter(item => item.depth === depth);
    group.forEach((item, index) => {
      const angle = (index / Math.max(group.length, 1)) * Math.PI * 2 - Math.PI / 2 + (depth % 2) * 0.12;
      const radius = Math.min(45, 23 + (depth - 1) * 20);
      atlasNodePositions.set(item.id, { x: 50 + Math.cos(angle) * radius, y: 50 + Math.sin(angle) * radius });
    });
  }
  const atlasNodes = atlasVisibleNodes.map(item => ({
    ...item,
    x: atlasNodePositions.get(item.id)?.x ?? 50,
    y: atlasNodePositions.get(item.id)?.y ?? 50,
  }));
  const atlasVisibleRelationships = (atlasResult?.relationships ?? []).filter(item =>
    (atlasCategoryFilter === "All" || item.category === atlasCategoryFilter)
    && (atlasSourceFilter === "All" || item.sourceKind === atlasSourceFilter)
    && (atlasProviderFilter === "All" || item.provider === atlasProviderFilter)
    && (!atlasProviderIdFilter.trim() || item.providerId === atlasProviderIdFilter.trim())
    && (atlasRelationshipFilter === "All" || item.relationType.toLocaleLowerCase("en-US").includes(atlasRelationshipFilter.toLocaleLowerCase("en-US")))
    && (!atlasEvidenceFilter.trim() || (item.evidence ?? "").toLocaleLowerCase("en-US").includes(atlasEvidenceFilter.trim().toLocaleLowerCase("en-US"))),
  );

  const searchAtlas = useCallback(async (
    title = atlasTitle,
    mediaCategory = atlasCategory,
    mediaUrl?: string | null,
    extra: Record<string, string> = {},
  ) => {
    const cleanTitle = title.trim();
    if (!guildId || !cleanTitle) {
      setAtlasError("Enter a media title to explore its connections.");
      return;
    }
    const requestedGuild = guildId;
    const requestId = ++atlasRequestGeneration.current;
    const params = new URLSearchParams({ title: cleanTitle, category: mediaCategory });
    if (mediaUrl) params.set("url", mediaUrl);
    for (const [key, value] of Object.entries(extra)) {
      if (value.trim()) params.set(key, value.trim());
    }
    setAtlasTitle(cleanTitle);
    setAtlasCategory(mediaCategory);
    setAtlasLoading(true);
    setAtlasError("");
    try {
      const result = await api<AtlasResponse>(
        "/api/guilds/" + encodeURIComponent(requestedGuild) + "/atlas?" + params.toString(),
        csrf,
      );
      if (requestId !== atlasRequestGeneration.current || activeGuildIdRef.current !== requestedGuild) return;
      setAtlasResult(result);
    } catch (error) {
      if (requestId !== atlasRequestGeneration.current || activeGuildIdRef.current !== requestedGuild) return;
      setAtlasError(errorMessage(error));
      setAtlasResult(null);
    } finally {
      if (requestId === atlasRequestGeneration.current) setAtlasLoading(false);
    }
  }, [atlasCategory, atlasTitle, csrf, guildId]);

  const atlasFilters = () => ({
    filter_category: atlasCategoryFilter === "All" ? "" : atlasCategoryFilter,
    source_kind: atlasSourceFilter === "All" ? "" : atlasSourceFilter,
    provider_filter: atlasProviderFilter === "All" ? "" : atlasProviderFilter,
    provider_id_filter: atlasProviderIdFilter,
    relationship_type: atlasRelationshipFilter === "All" ? "" : atlasRelationshipFilter,
    evidence: atlasEvidenceFilter,
  });

  const downloadAtlas = async (format: "json" | "svg" | "png") => {
    if (!atlasResult || !guildId || atlasExportBusy) return;
    setAtlasExportBusy(format);
    try {
      const params = new URLSearchParams({
        title: atlasResult.root.title,
        category: atlasResult.root.category,
        export: format,
        max_depth: "3",
        max_nodes: "40",
        ...atlasFilters(),
      });
      if (atlasResult.root.url) params.set("url", atlasResult.root.url);
      if (atlasResult.root.provider) params.set("provider", atlasResult.root.provider);
      if (atlasResult.root.providerId) params.set("provider_id", atlasResult.root.providerId);
      if (atlasPathTarget) {
        const target = atlasGraphNodes.find(node => node.id === atlasPathTarget);
        if (target) {
          params.set("target_title", target.title);
          params.set("target_category", target.category);
          if (target.url) params.set("target_url", target.url);
          if (target.provider) params.set("target_provider", target.provider);
          if (target.providerId) params.set("target_provider_id", target.providerId);
        }
      }
      const payload = await api<AtlasResponse>(
        "/api/guilds/" + encodeURIComponent(guildId) + "/atlas?" + params.toString(),
        csrf,
      );
      let blob: Blob;
      let filename = "lemegeton-atlas.json";
      if (format === "json") {
        blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      } else {
        if (!payload.export?.base64) throw new Error("The Atlas export did not return an image.");
        const binary = window.atob(payload.export.base64);
        const bytes = new Uint8Array(binary.length);
        for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
        blob = new Blob([bytes], { type: payload.export.mimeType });
        filename = payload.export.filename;
      }
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(objectUrl);
    } catch (error) {
      pushToast(errorMessage(error), true);
    } finally {
      setAtlasExportBusy("");
    }
  };

  return {
    atlasTitle, setAtlasTitle, atlasCategory, setAtlasCategory, atlasResult, atlasLoading, atlasError,
    setAtlasError, atlasCategoryFilter, setAtlasCategoryFilter, atlasSourceFilter, setAtlasSourceFilter,
    atlasProviderFilter, setAtlasProviderFilter, atlasProviderIdFilter, setAtlasProviderIdFilter,
    atlasRelationshipFilter, setAtlasRelationshipFilter, atlasEvidenceFilter, setAtlasEvidenceFilter,
    atlasPathTarget, setAtlasPathTarget, atlasExportBusy, atlasZoom, setAtlasZoom, searchAtlas,
    atlasFilters, downloadAtlas, atlasNodes, atlasVisibleNodes, atlasNodePositions, atlasVisibleEdges, atlasCategories, atlasProviders,
    atlasVisibleRelationships, resetAtlas, invalidateAtlasRequest,
  };
}
