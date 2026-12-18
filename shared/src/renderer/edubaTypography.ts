// Shared by the live EPUB, pagination measurement and Markdown reading surface.
export function edubaTypography(root:string, pageMargin=0) {
  return `
    ${root} :is(h1,h2,h3,h4,h5,h6) {
      font-family: "Pretendard","Noto Sans KR","Apple SD Gothic Neo",system-ui,sans-serif !important;
      font-weight: 750 !important;
      line-height: 1.35 !important;
      color: #20201f !important;
    }
    ${root} h1 { font-size: 2.15em !important; letter-spacing: -.025em }
    ${root} h2 { font-size: 1.32em !important }
    ${root} h3 { font-size: 1.14em !important }
    ${root} :is(h4,a[href]) { color: #b6461e !important }
    ${root} a[href] { text-decoration: none }
    ${root} a[href]:hover { text-decoration: underline }
    ${root} li::marker { color: #65635e }
    ${root} blockquote {
      background: #f3f0e8 !important; color: #20201f;
      border: none !important; border-radius: 10px; box-sizing: border-box;
      margin: .9em min(${pageMargin}px, 25%) !important;
      width: auto !important; max-width: none !important;
      padding: 15px 20px !important; font-style: normal;
      -webkit-box-decoration-break: clone; box-decoration-break: clone;
    }
    ${root} blockquote :is(p,li,h1,h2,h3,h4,h5,h6) {
      padding-inline: 0 !important;
    }
    ${root} blockquote blockquote { margin-inline: 0 !important; padding-inline: 0 !important }
    ${root} h2[data-heading-number]::before {
      content: attr(data-heading-number);
      display: inline-block; box-sizing: border-box; min-width: 2.15em;
      padding: .18em .38em; margin-inline-end: .58em; border-radius: 5px;
      background: #20201f; color: white; text-align: center; vertical-align: .12em;
      font: 750 .68em/1.4 system-ui; font-variant-numeric: tabular-nums;
    }
    ${root} blockquote > :first-child { margin-block-start: 0 }
    ${root} blockquote > :last-child { margin-block-end: 0 !important }
    ${root} :is(th,td) { border: 1px solid #d9d6ce; padding: .42em .65em }
    ${root} :is(th,pre,.callout) { background-color: #f3f0e8; color: #20201f }
    ${root} :is(pre,.callout) { border-radius: 10px }
    ${root} .ed-heading-number {
      display: inline-block; background: #20201f; color: white; border-radius: 5px;
      padding: .18em .38em; margin-inline-end: .58em; font-size: .68em;
    }
  `;
}
