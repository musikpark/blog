// The web editor supports literal MDX props, including the image collage array.
// Reject executable syntax in the actual MDX compiler before Astro renders it.
export default function remarkPublish() {
  function literal(node) {
    if (!node) return false;
    switch (node.type) {
      case 'Literal': return !node.regex && !node.bigint;
      case 'ArrayExpression': return node.elements.every(literal);
      case 'ObjectExpression': return node.properties.every(p =>
        p.type === 'Property' && p.kind === 'init' && !p.method && !p.computed && !p.shorthand &&
        (p.key.name ?? p.key.value) !== '__proto__' && literal(p.value));
      default: return false;
    }
  }
  function visit(node, file) {
    if (['mdxjsEsm', 'mdxFlowExpression', 'mdxTextExpression'].includes(node.type)) {
      file.fail('Web publishing does not support imports, exports or JavaScript expressions.', node);
    }
    if (node.type === 'mdxJsxFlowElement' || node.type === 'mdxJsxTextElement') {
      if (node.name && !/^(?:Img|ImgCollage|YouTube|Fold|[a-z][\w-]*)$/.test(node.name)) {
        file.fail('Unsupported component: ' + node.name, node);
      }
      for (const attr of node.attributes) {
        if (attr.type !== 'mdxJsxAttribute') file.fail('Spread attributes are not supported.', attr);
        if (attr.value && typeof attr.value !== 'string') {
          const body = attr.value.data?.estree?.body;
          if (body?.length !== 1 || !literal(body[0].expression)) {
            file.fail('Only literal component properties are supported.', attr);
          }
        }
      }
    }
    for (const child of node.children ?? []) visit(child, file);
  }
  return visit;
}
