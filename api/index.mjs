// Vercel serverless entry: every /api/* request is rewritten here (see vercel.json).
import { handle } from "../lib/app.mjs";
export default function handler(req, res) { return handle(req, res); }
