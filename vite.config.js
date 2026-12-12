import { defineConfig } from "vite";
import { basePath } from "./base-path.js";

export default defineConfig({ base: basePath(process.env.OPENCHAT_BASE_PATH) });
