import express from "express";
import path from "path";
import fs from "fs";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";
import dotenv from "dotenv";

// Load local environmental variables if present
dotenv.config();

const app = express();
const PORT = 3000;

app.use(express.json());

// Initialize Gemini SDK with User-Agent required for AI Studio builds
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    }
  }
});

// Helper: Recursively map out files inside the WaterReminder folder
function scanDirectory(dirPath: string, rootDir: string): any[] {
  const result: any[] = [];
  if (!fs.existsSync(dirPath)) return result;

  const files = fs.readdirSync(dirPath);
  for (const file of files) {
    if (file === "node_modules" || file === ".git" || file === "build" || file === ".dart_tool") {
      continue;
    }

    const fullPath = path.join(dirPath, file);
    const relPath = path.relative(rootDir, fullPath);
    const stat = fs.statSync(fullPath);

    if (stat.isDirectory()) {
      result.push({
        name: file,
        path: relPath,
        type: "directory",
        children: scanDirectory(fullPath, rootDir)
      });
    } else {
      result.push({
        name: file,
        path: relPath,
        type: "file"
      });
    }
  }

  // Sort directories first, then files alphabetically
  return result.sort((a, b) => {
    if (a.type !== b.type) {
      return a.type === "directory" ? -1 : 1;
    }
    return a.name.localeCompare(b.name);
  });
}

// --- API ENDPOINTS ---

// Health check
app.get("/api/health", (req, res) => {
  res.json({ status: "healthy", timestamp: new Date().toISOString() });
});

// Get the directory tree for the Flutter project
app.get("/api/project-tree", (req, res) => {
  const projectRoot = path.join(process.cwd(), "WaterReminder");
  try {
    const tree = scanDirectory(projectRoot, projectRoot);
    res.json({ tree });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// Fetch raw content of a specific file inside the Flutter project
app.get("/api/project-file", (req, res) => {
  const relPath = req.query.path as string;
  if (!relPath) {
    return res.status(400).json({ error: "Missing file path parameter" });
  }

  const projectRoot = path.join(process.cwd(), "WaterReminder");
  const fullPath = path.join(projectRoot, relPath);

  // Directory traversal security guard
  if (!fullPath.startsWith(projectRoot)) {
    return res.status(403).json({ error: "Access denied" });
  }

  try {
    if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
      const content = fs.readFileSync(fullPath, "utf-8");
      res.json({ content, path: relPath });
    } else {
      res.status(404).json({ error: "File not found" });
    }
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// Call Gemini server-side to customize reminder configuration parameters
app.post("/api/customize-reminder", async (req, res) => {
  const { prompt } = req.body;
  if (!prompt) {
    return res.status(400).json({ error: "Prompt is required" });
  }

  try {
    const systemInstruction = `
      You are an elite Flutter and Mobile UX Designer. The user wants to personalize their Water Reminder Android application into a customized schedule (e.g. coffee breaks, stretching, posture correction, meditation, study timers).
      Generate a customized, themed application setup that aligns with the prompt.
      Return the configuration in raw JSON format matching this schema:
      {
        "appName": "String", // Customized app name (e.g., 'Stretch Reminder', 'Posture Alarm')
        "notificationTitle": "String", // The title of the alert notification (e.g., '🧘 Posture Check!')
        "notificationMessage": "String", // The body reminder message (e.g., 'Sit up straight and roll your shoulders.')
        "primaryColor": "String", // Hex color (e.g., '#10B981')
        "accentColor": "String", // Hex color (e.g., '#34D399')
        "suggestedInterval": 30, // Suggested default interval in minutes
        "motivationalTips": ["String", "String", "String"] // 3 themed custom tips to show on stats screen
      }
    `;

    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: `The user wants: "${prompt}"`,
      config: {
        systemInstruction,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          required: ["appName", "notificationTitle", "notificationMessage", "primaryColor", "accentColor", "suggestedInterval", "motivationalTips"],
          properties: {
            appName: { type: Type.STRING },
            notificationTitle: { type: Type.STRING },
            notificationMessage: { type: Type.STRING },
            primaryColor: { type: Type.STRING },
            accentColor: { type: Type.STRING },
            suggestedInterval: { type: Type.INTEGER },
            motivationalTips: {
              type: Type.ARRAY,
              items: { type: Type.STRING }
            }
          }
        }
      }
    });

    const configText = response.text?.trim() || "{}";
    const appConfig = JSON.parse(configText);

    // --- REWRITE DART CONSTANTS ---
    const projectRoot = path.join(process.cwd(), "WaterReminder");
    const constantsPath = path.join(projectRoot, "lib/constants/app_constants.dart");

    if (fs.existsSync(constantsPath)) {
      // Re-create the complete app_constants.dart with the newly customized values!
      const newDartContent = `/// Centralized constants for the Water Reminder application.
/// Custom Personalized Version
class AppConstants {
  // App Metadata
  static const String appName = '${appConfig.appName.replace(/'/g, "\\'")}';
  static const String appVersion = '1.0.0';

  // SharedPreferences Keys
  static const String prefSelectedInterval = 'selected_interval_value';
  static const String prefSelectedUnit = 'selected_interval_unit';
  static const String prefReminderActive = 'reminder_active_state';
  static const String prefRemindersCompleted = 'reminders_completed_count';
  static const String prefWaterLoggedGlasses = 'water_logged_glasses_count';
  static const String prefDarkModeEnabled = 'dark_mode_enabled_state';
  static const String prefLastResetDate = 'last_reset_date';

  // Default values
  static const int defaultIntervalMinutes = ${appConfig.suggestedInterval};
  static const String defaultUnit = 'minutes'; // 'minutes' or 'hours'

  // Presets (Quick Select)
  static const List<int> commonIntervals = [10, 15, 20, 30, 45, 60];

  // Notifications Config
  static const String notificationChannelId = 'water_reminder_channel_id';
  static const String notificationChannelName = '${appConfig.appName.replace(/'/g, "\\'")} Channel';
  static const String notificationChannelDesc = 'Provides themed reminders at scheduled intervals.';
  static const int notificationId = 8888;

  // Custom Reminder Content
  static const String notificationTitle = '${appConfig.notificationTitle.replace(/'/g, "\\'")}';
  static const String notificationMessage = '${appConfig.notificationMessage.replace(/\n/g, "\\n").replace(/'/g, "\\'")}';

  // Limits for validation
  static const int minIntervalValue = 1;
  static const int maxIntervalMinutes = 1440; // 24 hours
}
`;
      fs.writeFileSync(constantsPath, newDartContent, "utf-8");
    }

    res.json({ success: true, config: appConfig });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// --- VITE MIDDLEWARE CONFIGURATION ---

async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    // Development Mode: Mount Vite's HMR-free Dev middleware
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    // Production Mode: Serve the static assets compiled in /dist
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`[Express] Server active on port ${PORT}`);
  });
}

startServer();
