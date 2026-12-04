
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "STATION0_");

  const config = {
    plugins: [react()],

    preview: {
      allowedHosts: ["rfid-roll.sugidigital.org"],
    },

    server: {
      host: "127.0.0.1",

      proxy: {
        // ===================================
        // STATION 0 - REGISTRATION & RFID
        // ===================================
        "/api/device-health/status": {
          target: "http://127.0.0.1:3101",
          changeOrigin: true,
        },

        "/api/device-health/fault-history": {
          target: "http://127.0.0.1:3101",
          changeOrigin: true,
        },

        "/api/station0": {
          target: "http://127.0.0.1:3101",
          changeOrigin: true,

          configure(proxy) {
            proxy.on("proxyReq", (proxyReq, req) => {
              const path = req.url || "";

              const isHistory =
                req.method === "GET" &&
                path.startsWith("/api/station0/registrations");

              const isRegistration =
                req.method === "POST" &&
                path.startsWith("/api/station0/register");

              const isReaderLatest =
                req.method === "GET" &&
                path.startsWith("/api/station0/reader/latest");

              if (isHistory || isRegistration) {
                proxyReq.setHeader(
                  "x-station0-token",
                  env.STATION0_API_TOKEN || ""
                );
              }

              if (isReaderLatest) {
                proxyReq.setHeader(
                  "x-reader-token",
                  env.STATION0_READER_TOKEN || ""
                );
              }
            });
          },
        },

        // ===================================
        // STATION 1 - PK STORAGE
        // ===================================
        "/api/station4": {
          target: "http://127.0.0.1:3101",
          changeOrigin: true,
        },

        // STATION 5 - READ-ONLY TAG RETURN DASHBOARD
        "/api/station5/dashboard-readonly": {
          target: "http://127.0.0.1:3101",
          changeOrigin: true,
        },
        "/api/station1": {
          target: "http://127.0.0.1:3101",
          changeOrigin: true,

          configure(proxy) {
            proxy.on("proxyReq", (proxyReq) => {
              proxyReq.setHeader(
                "x-station0-token",
                env.STATION0_API_TOKEN || ""
              );
            });
          },
        },
      },
    },
  };

  // Reuse Station 0/1 API rules in preview mode.
  config.preview.proxy = {
    ...config.server.proxy,

    "/api/trial-reset": {
      target: "http://127.0.0.1:3101",
      changeOrigin: true,
    },

    "/api/status": {
      target: "http://127.0.0.1:3101",
      changeOrigin: true,
    },

    
    "/api/station3/status": {
      target: "http://127.0.0.1:3101",
      changeOrigin: true,
    },

    "/api/station3/rolls": {
      target: "http://127.0.0.1:3101",
      changeOrigin: true,
    },

    "/api/station3/shipments": {
      target: "http://127.0.0.1:3101",
      changeOrigin: true,
    },

    "/api/station2": {
      target: "http://127.0.0.1:3101",
      changeOrigin: true,
    },
  };

  return config;
});
