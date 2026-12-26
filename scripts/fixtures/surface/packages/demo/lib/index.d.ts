import type { Hidden } from "./hidden.js";
export type Shown = { readonly label: string };
export declare function visible(shown: Shown): Hidden;
