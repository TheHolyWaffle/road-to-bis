interface FixturePicture {
  src: string;
  width: number;
}

declare module '*.png' {
  const content: FixturePicture;
  export default content;
}

declare const process: { env: Record<string, string | undefined> };

declare const console: { warn(...data: any[]): void };
