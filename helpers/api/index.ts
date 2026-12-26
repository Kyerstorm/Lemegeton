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
} from "./registry.js";
export {
  ApiFallbackExhaustedError,
  executeApiFallback,
  mergeApiRecords,
  type ApiFallbackAdapter,
  type ApiProviderResult,
  type MergedApiRecord,
  type SourcedApiRecord,
} from "./fallback.js";
export {
  ProviderCircuitOpenError,
  ProviderHealthRegistry,
  providerHealth,
  isTransientProviderStatus,
  type ProviderHealthOptions,
  type ProviderHealthSnapshot,
} from "./provider-health.js";
