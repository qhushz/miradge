const { spawn } = require("node:child_process");

const MAX_SPEECH_CHARS = 3000;

function encodePowerShell(script) {
  return Buffer.from(script, "utf16le").toString("base64");
}

function createVoiceOutput({ spawnProcess = spawn, platform = process.platform, onComplete = () => {} } = {}) {
  let processRef = null;
  function stop() {
    if (!processRef) return { stopped: false };
    const current = processRef;
    processRef = null;
    try { current.kill(); } catch {}
    return { stopped: true };
  }
  function speak(text, options = {}) {
    const message = String(text || "").trim().slice(0, MAX_SPEECH_CHARS);
    if (!message) throw new Error("Enter text for MIRADGE to speak.");
    if (platform !== "win32") throw new Error("Local Windows speech output is available only on Windows.");
    stop();
    const gender = options.gender === "female" ? "Female" : options.gender === "male" ? "Male" : "";
    const rate = Number.isInteger(options.rate) && options.rate >= -5 && options.rate <= 5 ? options.rate : 0;
    const pick = gender ? "try { $speaker.SelectVoiceByHints([System.Speech.Synthesis.VoiceGender]::" + gender + ") } catch {}; " : "";
    // Base64 keeps user content out of the PowerShell source and avoids shell interpolation.
    const payload = Buffer.from(message, "utf8").toString("base64");
    const script = "$ErrorActionPreference='Stop'; Add-Type -AssemblyName System.Speech; $bytes=[Convert]::FromBase64String('" + payload + "'); $text=[Text.Encoding]::UTF8.GetString($bytes); $speaker=New-Object System.Speech.Synthesis.SpeechSynthesizer; " + pick + "$speaker.Rate=" + rate + "; $speaker.Speak($text); $speaker.Dispose()";
    const child = spawnProcess("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encodePowerShell(script)], {
      windowsHide: true, shell: false, stdio: "ignore"
    });
    processRef = child;
    child.once("close", () => { if (processRef === child) processRef = null; onComplete(); });
    child.once("error", () => { if (processRef === child) processRef = null; onComplete(); });
    return { started: true, chars: message.length };
  }
  return { speak, stop, status: () => ({ speaking: Boolean(processRef) }) };
}

module.exports = { createVoiceOutput, encodePowerShell, MAX_SPEECH_CHARS };
