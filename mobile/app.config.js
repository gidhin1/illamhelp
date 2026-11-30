export default ({ config }) => {
  const callback = process.env.EXPO_PUBLIC_ANDROID_AUTH_REDIRECT_URI;
  if (!callback) return config;
  const url = new URL(callback);
  if (url.protocol !== "https:" || url.pathname !== "/auth/android/callback"
      || url.port || url.search || url.hash || url.username || url.password) {
    throw new Error("Use an HTTPS Android App Link ending in /auth/android/callback.");
  }
  return {
    ...config,
    android: {
      ...config.android,
      intentFilters: [
        ...(config.android?.intentFilters ?? []),
        {
          action: "VIEW",
          autoVerify: true,
          category: ["BROWSABLE", "DEFAULT"],
          data: [{ scheme: "https", host: url.hostname, path: url.pathname }]
        }
      ]
    }
  };
};
