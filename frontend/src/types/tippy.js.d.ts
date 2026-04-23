/**
 * Type declarations for tippy.js.
 * The package doesn't ship .d.ts files in its dist,
 * so we declare the module here for TypeScript compatibility.
 */
declare module 'tippy.js' {
  interface TippyOptions {
    content?: string | Element;
    allowHTML?: boolean;
    placement?:
      | 'top'
      | 'bottom'
      | 'left'
      | 'right'
      | 'auto'
      | 'auto-start'
      | 'auto-end'
      | 'top-start'
      | 'top-end'
      | 'bottom-start'
      | 'bottom-end'
      | 'right-start'
      | 'right-end'
      | 'left-start'
      | 'left-end';
    trigger?: string;
    interactive?: boolean;
    appendTo?: string | Element | ((referrer: Element) => Element);
    theme?: string;
    animation?: string;
    delay?: number | [number, number];
    duration?: number | [number, number];
    offset?: [number, number];
    hideOnClick?: boolean | 'toggle';
    showOnCreate?: boolean;
    [key: string]: unknown;
  }

  interface Instance {
    setProps(options: TippyOptions): void;
    setContent(content: string | Element): void;
    show(): void;
    hide(): void;
    destroy(): void;
    state: {
      isEnabled: boolean;
      isVisible: boolean;
      isDestroyed: boolean;
    };
  }

  interface Tippy {
    (targets: string | Element | Element[], options?: TippyOptions): Instance | Instance[];
    setDefaultProps(options: TippyOptions): void;
  }

  const tippy: Tippy;
  export default tippy;
  export { tippy };
}
