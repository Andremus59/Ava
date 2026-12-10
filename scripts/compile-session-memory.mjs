#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  safeReadJsonWithBackup,
  safeAtomicWriteJson,
  compileSessionExchangesWithGemini,
} = require("../electron/sessionCompiler.cjs");

function getCandidateStorePaths() {
  const candidates = [path.resolve(process.cwd(), ".data", "ava-memory.json")];

  const appData =
    process.env.APPDATA ||
    (process.platform === "darwin"
      ? path.join(os.homedir(), "Library", "Application Support")
      : path.join(os.homedir(), ".config"));

  for (const appFolder of ["Ava", "ava", "react-example", "Electron"]) {
    const p = path.join(appData, appFolder, "ava-persistence.json");
    if (fs.existsSync(p)) candidates.push(p);
  }
  return candidates;
}

function resolveGeminiKey() {
  const direct =
    process.env.GEMINI_API_KEY ||
    process.env.VITE_GEMINI_API_KEY ||
    process.env.API_KEY ||
    "";
  if (direct && direct !== "MY_GEMINI_API_KEY") return direct.trim();

  for (const envName of [".env.local", ".env"]) {
    const envPath = path.resolve(process.cwd(), envName);
    if (!fs.existsSync(envPath)) continue;
    const raw = fs.readFileSync(envPath, "utf8");
    for (const keyName of ["GEMINI_API_KEY", "VITE_GEMINI_API_KEY", "API_KEY"]) {
      const m = raw.match(new RegExp(`^\\s*${keyName}\\s*=\\s*(.+?)\\s*$`, "m"));
      if (m && m[1]) {
        const val = m[1].replace(/^["']|["']$/g, "").trim();
        if (val && val !== "MY_GEMINI_API_KEY") return val;
      }
    }
  }
  return "";
}

async function main() {
  const explicitTarget = process.argv[2] ? path.resolve(process.argv[2]) : null;
  const targets = explicitTarget ? [explicitTarget] : getCandidateStorePaths();
  const apiKey = resolveGeminiKey();

  let processedAny = false;
  for (const storePath of targets) {
    if (!fs.existsSync(storePath) && !fs.existsSync(`${storePath}.bak`)) {
      continue;
    }
    processedAny = true;
    const current = safeReadJsonWithBackup(storePath);
    const settings = current.settings || {};
    const companionName = settings.name || "Clara";
    const language = settings.language === "en" ? "en" : "fr";

    const compiled = await compileSessionExchangesWithGemini({
      apiKey,
      transcripts: current.transcripts || [],
      existingMemory: current.memory || { facts: [], sessions: [] },
      lastExtractedMessageId: current.lastExtractedMessageId || null,
      companionName,
      language,
      updateSessionId: current.activeSessionId || null,
      timeoutMs: 4500,
    });

    if (compiled.compiledTurnsCount > 0) {
      const nextStore = {
        ...current,
        memory: compiled.memory,
        transcripts: compiled.transcripts,
        lastExtractedMessageId: compiled.lastExtractedMessageId,
        activeSessionId: compiled.sessionId || current.activeSessionId || null,
        updatedAt: new Date().toISOString(),
      };
      safeAtomicWriteJson(storePath, nextStore);
      console.log(
        `[OK] ${storePath}: ${compiled.compiledTurnsCount} échange(s) compilé(s), +${compiled.addedFactsCount} fait(s), résumé=${compiled.summarySaved} (IA=${compiled.usedAi}).`
      );
    } else {
      console.log(`[OK] ${storePath}: aucun nouvel échange en attente de compilation.`);
    }
  }

  if (!processedAny) {
    console.log("Aucun fichier de session Ava trouvé à compiler pour le moment.");
  }
}

main().catch((err) => {
  console.error("Erreur compilation session:", err);
  process.exit(1);
});
