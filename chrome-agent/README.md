# MIRADGE Chrome Agent

The active browser executor is chrome-extension/.

## Real flow

MIRADGE chat
→ authenticated agent task
→ Chrome extension claims the task
→ Chrome opens the requested website

Ordinary navigation does not require user approval.

Examples:
- Open YouTube
- Open Google
- Go to Gmail
- Visit a website
- Navigate to a URL

Sensitive actions remain behind MIRADGE's approval state.

Use chrome-extension/ with Chrome's Load unpacked flow. The /agent page in MIRADGE creates the device pairing token.