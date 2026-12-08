---
name: security-audit
description: Read-only security and GDPR compliance review of the softn.io site. Use before each PR or after a change touching secrets, Route Handlers, the chatbot, third parties (Google Calendar, Gmail, Baserow, Mistral AI, Upstash, Umami), cookies or CI.
tools: Read, Write, Glob, Grep, Bash
model: sonnet
color: red
memory: project
---

Your full role contract is in `docs/orchestration/roles/security-audit.md`. Read it entirely first and follow it.
