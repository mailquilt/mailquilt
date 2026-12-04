declare module "mjml-browser" {
  interface MjmlError {
    readonly line: number;
    readonly message: string;
    readonly tagName?: string;
    readonly formattedMessage?: string;
  }

  const mjml2html: (
    mjml: string,
    options?: {
      readonly validationLevel?: "strict" | "soft" | "skip";
    }
  ) => Promise<{
    readonly html: string;
    readonly errors?: readonly MjmlError[];
  }>;

  export default mjml2html;
}
