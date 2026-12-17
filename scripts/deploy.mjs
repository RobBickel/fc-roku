import { host, sideload } from "./roku.mjs";
await sideload("build/app");
console.log(`installed fire_channel (dev) on ${host}`);
