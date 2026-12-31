export {
  API_ACCESS_PRIORITY,
  API_ENDPOINT_MATCHERS,
  API_FALLBACK_ROUTES,
  API_PROVIDER_REGISTRY,
  getApiAccessMethod,
  getApiFallbackRoute,
  getApiProvider,
  isApiFallbackEligible,
  resolveApiProviderId,
  type ApiAccessMethod,
  type ApiEndpointMatcher,
  type ApiProviderDefinition,
} from "@/helpers/api/registry.js";
export {
  ApiFallbackExhaustedError,
  executeApiFallback,
  mergeApiRecords,
  type ApiFallbackAdapter,
  type ApiProviderResult,
  type MergedApiRecord,
  type SourcedApiRecord,
} from "@/helpers/api/fallback.js";
export {
  ProviderCircuitOpenError,
  ProviderHealthRegistry,
  providerHealth,
  isTransientProviderStatus,
  type ProviderHealthOptions,
  type ProviderHealthSnapshot,
} from "@/helpers/api/provider-health.js";
