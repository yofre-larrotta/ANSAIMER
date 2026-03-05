import { createServer, type IncomingMessage, type ServerResponse } from "http";

process.on('uncaughtException', (err) => {
  console.error('Uncaught exception (kept alive):', err.message);
});

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled rejection (kept alive):', reason instanceof Error ? reason.message : reason);
});

declare module "http" {
  interface IncomingMessage {
    rawBody: unknown;
  }
}

let expressApp: any = null;

const httpServer = createServer((req: IncomingMessage, res: ServerResponse) => {
  if (!expressApp) {
    if (req.url === "/" || req.url === "/api/health") {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end("OK");
      return;
    }
    res.writeHead(503, { "Content-Type": "text/plain" });
    res.end("Starting...");
    return;
  }
  expressApp(req, res);
});

const port = parseInt(process.env.PORT || "5000", 10);
httpServer.listen(port, "0.0.0.0", () => {
  console.log(`${new Date().toLocaleTimeString("en-US")} [express] serving on port ${port}`);
});

export function log(message: string, source = "express") {
  const formattedTime = new Date().toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });
  console.log(`${formattedTime} [${source}] ${message}`);
}

async function initializeApp() {
  try {
    const express = await import("express");
    const { registerRoutes } = await import("./routes");
    const { serveStatic } = await import("./static");

    const app = express.default();

    app.get("/api/health", (_req: any, res: any) => {
      res.status(200).json({ status: "ok" });
    });

    app.use(
      express.default.json({
        verify: (req: any, _res: any, buf: any) => {
          req.rawBody = buf;
        },
      }),
    );

    app.use(express.default.urlencoded({ extended: false }));

    app.use((req: any, res: any, next: any) => {
      const start = Date.now();
      const path = req.path;
      let capturedJsonResponse: Record<string, any> | undefined = undefined;

      const originalResJson = res.json;
      res.json = function (bodyJson: any, ...args: any[]) {
        capturedJsonResponse = bodyJson;
        return originalResJson.apply(res, [bodyJson, ...args]);
      };

      res.on("finish", () => {
        const duration = Date.now() - start;
        if (path.startsWith("/api")) {
          let logLine = `${req.method} ${path} ${res.statusCode} in ${duration}ms`;
          if (capturedJsonResponse) {
            logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
          }
          log(logLine);
        }
      });

      next();
    });

    await registerRoutes(httpServer, app);

    app.use((err: any, _req: any, res: any, _next: any) => {
      const status = err.status || err.statusCode || 500;
      const message = err.message || "Internal Server Error";
      res.status(status).json({ message });
      throw err;
    });

    if (process.env.NODE_ENV === "production") {
      serveStatic(app);
    } else {
      const { setupVite } = await import("./vite");
      await setupVite(httpServer, app);
    }

    expressApp = app;
    log("All routes initialized");
  } catch (error) {
    log(`Initialization error: ${error}`, "error");
    console.error(error);
  }
}

initializeApp();
