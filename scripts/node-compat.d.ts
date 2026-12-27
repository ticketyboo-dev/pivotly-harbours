declare module 'node:fs' {
  export function existsSync(p: string): boolean;
  export function mkdirSync(p: string, opts?: { recursive?: boolean }): void;
  export function readFileSync(p: string, enc: 'utf8'): string;
  export function writeFileSync(p: string, data: string): void;
}

declare module 'node:path' {
  export function resolve(...segments: string[]): string;
  export function dirname(p: string): string;
}

declare const process: {
  argv: string[];
  env: Record<string, string | undefined>;
  cwd(): string;
  exit(code?: number): never;
};
