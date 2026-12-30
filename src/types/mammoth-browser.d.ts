declare module 'mammoth/mammoth.browser.min' {
  interface ImageHandlerInput {
    contentType: string;
    read(encoding: 'base64'): Promise<string>;
  }
  interface ConvertOptions {
    convertImage?: unknown;
  }
  interface ConvertResult {
    value: string;
    messages: Array<{ type: string; message: string }>;
  }
  const mammoth: {
    convertToHtml(input: { arrayBuffer: ArrayBuffer }, options?: ConvertOptions): Promise<ConvertResult>;
    images: {
      imgElement(handler: (image: ImageHandlerInput) => Promise<{ src: string }>): unknown;
    };
  };
  export default mammoth;
}
