# MIRADGE execution roadmap

## Product direction

MIRADGE is the user's execution layer: a multimodal AI workspace that can move from conversation to real work.

Core sequence:
1. Reliable core chat
2. One real agent workflow
3. Persistent memory
4. Tool and computer execution
5. Users and revenue
6. Broader infrastructure

## Architecture

User
-> MIRADGE web app
-> secure server session
-> MIRADGE driver/provider layer
-> tools and web
-> future MIRADGE Desktop Agent
-> Chrome / Windows / applications

The desktop agent is the long-term bridge for real computer control. Sensitive actions such as payments, OTPs, credentials, CAPTCHAs, sending messages, and bookings require explicit user confirmation at the critical step.

## Provider strategy

The provider driver is server-only.

Current pool:
- Groq
- Cerebras
- Gemini
- OpenAI
- DeepSeek
- OpenRouter
- Mistral
- Cohere
- Hugging Face
- Lovable Gateway fallback

Multiple keys for a provider are treated as failover capacity. A provider failure must not expose secrets or break the conversation when another configured provider can answer.

## Product constraints

- Do not claim an integration works until it has been verified.
- Do not expose API keys to the browser.
- Do not rebuild working backend systems for visual changes.
- Prefer small verified changes over large rewrites.
- Do not promise unlimited image/video generation without a real provider and quota path.
- Text reliability comes before expensive multimodal infrastructure.

## Immediate launch priorities

- Make the production provider pool healthy.
- Verify authentication and guest chat.
- Verify quota behavior.
- Verify streaming.
- Verify the theme/logo system.
- Verify the first real agent workflow end-to-end.
- Then build memory and computer-use execution on top of the stable core.
