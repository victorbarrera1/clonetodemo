# Invite Starter

A deliberately small Next.js starter used as the reference template for CloneToDemo.
It lists the members of a team and sends invitation emails through [Resend](https://resend.com).

Running it as cloned requires a real `RESEND_API_KEY`. Without one, the first invitation fails
with `Missing API key`, which is the problem CloneToDemo solves.

```bash
cp .env.example .env.local   # then set a real RESEND_API_KEY
npm ci
npm run dev
```
