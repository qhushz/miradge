# MIRADGE provider environment contract

Configure these as server-side Vercel secrets. Never put real values in Git.

Provider key slots:
- GROQ_API_KEY, GROQ_API_KEY_2
- CEREBRAS_API_KEY, CEREBRAS_API_KEY_2, CEREBRAS_API_KEY_3
- GEMINI_API_KEY, GEMINI_API_KEY_2, GEMINI_API_KEY_3
- OPENAI_API_KEY, OPENAI_API_KEY_2, OPENAI_API_KEY_3
- DEEPSEEK_API_KEY, DEEPSEEK_API_KEY_2, DEEPSEEK_API_KEY_3
- OPENROUTER_API_KEY, OPENROUTER_API_KEY_2, OPENROUTER_API_KEY_3
- MISTRAL_API_KEY
- COHERE_API_KEY
- HUGGINGFACE_API_KEY

Existing application infrastructure also expects:
- LOVABLE_API_KEY (fallback only)
- SUPABASE_URL
- SUPABASE_SERVICE_ROLE_KEY

MIRADGE never exposes provider keys to the browser. The driver reads them only on the server and silently fails over when a provider/key returns an error.

Current primary models:
- Groq: openai/gpt-oss-120b
- Cerebras: gpt-oss-120b
- Gemini: gemini-3.8-flash
- OpenRouter: google/gemini-3.8-flash

Before a production rollout, configure the required secrets in Vercel Production and redeploy.