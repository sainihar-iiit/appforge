import { parse } from '@babel/parser';
import type { GeneratedScreen, EditableElementOverrides, ScreenElementOverrides, WorkspaceProjectFile } from '@/lib/project-agent-types';

type AstNode = {
  type: string;
  start: number | null;
  end: number | null;
  [key: string]: unknown;
};

type SourceEdit = { start: number; end: number; text: string };

const styleKeys: (keyof EditableElementOverrides)[] = [
  'color',
  'backgroundColor',
  'fontSize',
  'fontWeight',
  'textAlign',
  'padding',
  'margin',
  'width',
  'height',
  'flexDirection',
  'alignItems',
  'borderColor',
  'borderWidth',
  'borderRadius',
  'opacity',
];

function isAstNode(value: unknown): value is AstNode {
  return typeof value === 'object'
    && value !== null
    && 'type' in value
    && typeof value.type === 'string'
    && 'start' in value
    && typeof value.start === 'number'
    && 'end' in value
    && typeof value.end === 'number';
}

function visitAst(node: unknown, visitor: (node: AstNode) => void) {
  if (!isAstNode(node)) return;
  visitor(node);
  for (const [key, value] of Object.entries(node)) {
    if (['loc', 'extra', 'tokens', 'comments', 'errors'].includes(key)) continue;
    if (Array.isArray(value)) {
      for (const child of value) visitAst(child, visitor);
    } else {
      visitAst(value, visitor);
    }
  }
}

function jsxName(node: unknown) {
  if (!isAstNode(node)) return '';
  if (node.type === 'JSXIdentifier' && typeof node.name === 'string') return node.name;
  return '';
}

function attributesOf(node: AstNode) {
  const openingElement = node.openingElement;
  if (!isAstNode(openingElement) || !Array.isArray(openingElement.attributes)) return [];
  return openingElement.attributes.filter(isAstNode);
}

function attributeName(node: AstNode) {
  return node.type === 'JSXAttribute' ? jsxName(node.name) : '';
}

function staticAttributeValue(node: AstNode) {
  const value = node.value;
  return isAstNode(value) && value.type === 'StringLiteral' && typeof value.value === 'string'
    ? value.value
    : null;
}

function getStaticTestId(node: AstNode) {
  const attribute = attributesOf(node).find((item) => attributeName(item) === 'testID');
  return attribute ? staticAttributeValue(attribute) : null;
}

function findEditableText(node: AstNode, targetTestId: string): AstNode | null {
  if (!Array.isArray(node.children)) return null;
  if (node.type === 'JSXElement') {
    const openingElement = node.openingElement;
    if (!isAstNode(openingElement)) return null;
    if (jsxName(openingElement.name) === 'Text') return node;
  }

  for (const child of node.children) {
    if (!isAstNode(child)) continue;
    if (child.type === 'JSXElement') {
      const childTestId = getStaticTestId(child);
      if (childTestId && childTestId !== targetTestId) continue;
      const textNode = findEditableText(child, targetTestId);
      if (textNode) return textNode;
    } else if (child.type === 'JSXFragment') {
      const textNode = findEditableText(child, targetTestId);
      if (textNode) return textNode;
    }
  }
  return null;
}

function makeStyleObject(overrides: EditableElementOverrides) {
  const entries: string[] = [];
  for (const key of styleKeys) {
    const value = overrides[key];
    if (value === undefined) continue;
    if (typeof value === 'string') {
      if (['color', 'backgroundColor', 'borderColor'].includes(key) && !/^#[0-9a-f]{6}$/i.test(value)) {
        throw new Error(`The ${key} override must be a six-digit hex color.`);
      }
      if (key === 'fontWeight' && !['400', '500', '600', '700'].includes(value)) {
        throw new Error('The fontWeight override is invalid.');
      }
      if (key === 'textAlign' && !['left', 'center', 'right'].includes(value)) {
        throw new Error('The textAlign override is invalid.');
      }
      if (key === 'flexDirection' && !['row', 'column'].includes(value)) {
        throw new Error('The flexDirection override is invalid.');
      }
      if (key === 'alignItems' && !['flex-start', 'center', 'flex-end'].includes(value)) {
        throw new Error('The alignItems override is invalid.');
      }
      entries.push(`${key}: ${JSON.stringify(value)}`);
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      entries.push(`${key}: ${value}`);
    } else {
      throw new Error(`The ${key} override is invalid.`);
    }
  }
  return entries.length ? `{ ${entries.join(', ')} }` : '';
}

function addStyleEdit(source: string, node: AstNode, styleObject: string): SourceEdit {
  const attributes = attributesOf(node);
  const styleAttribute = attributes.find((attribute) => attributeName(attribute) === 'style');
  if (styleAttribute) {
    const value = styleAttribute.value;
    if (
      !isAstNode(value)
      || value.type !== 'JSXExpressionContainer'
      || !isAstNode(value.expression)
      || value.expression.start === null
      || value.expression.end === null
      || styleAttribute.start === null
      || styleAttribute.end === null
    ) {
      throw new Error('The generated screen has an unsupported style attribute.');
    }
    const previousStyle = source.slice(value.expression.start, value.expression.end);
    return {
      start: styleAttribute.start,
      end: styleAttribute.end,
      text: `style={[(${previousStyle}), ${styleObject}]}`,
    };
  }

  const openingElement = node.openingElement;
  if (!isAstNode(openingElement) || openingElement.end === null || typeof openingElement.selfClosing !== 'boolean') {
    throw new Error('The generated screen has an invalid JSX element.');
  }
  const insertionPoint = openingElement.end - (openingElement.selfClosing ? 2 : 1);
  return { start: insertionPoint, end: insertionPoint, text: ` style={${styleObject}}` };
}

function textEditFor(node: AstNode, text: string, targetTestId: string): SourceEdit | null {
  const textNode = findEditableText(node, targetTestId);
  if (!textNode) {
    const openingElement = node.openingElement;
    if (!isAstNode(openingElement) || jsxName(openingElement.name) !== 'TextInput') return null;
    const placeholder = attributesOf(node).find((attribute) => attributeName(attribute) === 'placeholder');
    if (placeholder && placeholder.start !== null && placeholder.end !== null) {
      return {
        start: placeholder.start,
        end: placeholder.end,
        text: `placeholder={${JSON.stringify(text)}}`,
      };
    }
    if (openingElement.end === null || typeof openingElement.selfClosing !== 'boolean') return null;
    const insertionPoint = openingElement.end - (openingElement.selfClosing ? 2 : 1);
    return {
      start: insertionPoint,
      end: insertionPoint,
      text: ` placeholder={${JSON.stringify(text)}}`,
    };
  }
  if (!Array.isArray(textNode.children)) return null;
  const openingElement = textNode.openingElement;
  const closingElement = textNode.closingElement;
  if (!isAstNode(openingElement) || !isAstNode(closingElement) || openingElement.end === null || closingElement.start === null) {
    return null;
  }
  let containsOtherEditable = false;
  visitAst(textNode, (child) => {
    if (child === textNode || child.type !== 'JSXElement') return;
    const childTestId = getStaticTestId(child);
    if (childTestId && childTestId !== targetTestId) containsOtherEditable = true;
  });
  if (containsOtherEditable) return null;
  return {
    start: openingElement.end,
    end: closingElement.start,
    text: `{${JSON.stringify(text)}}`,
  };
}

function imageSourceEdit(node: AstNode, imageUrl: string): SourceEdit {
  const openingElement = node.openingElement;
  if (!isAstNode(openingElement) || !['Image', 'ImageBackground'].includes(jsxName(openingElement.name))) {
    throw new Error('Editable image components must use React Native Image or ImageBackground.');
  }

  const sourceAttribute = attributesOf(node).find((attribute) => attributeName(attribute) === 'source');
  if (sourceAttribute && sourceAttribute.start !== null && sourceAttribute.end !== null) {
    return {
      start: sourceAttribute.start,
      end: sourceAttribute.end,
      text: `source={{ uri: ${JSON.stringify(imageUrl)} }}`,
    };
  }

  if (openingElement.end === null || typeof openingElement.selfClosing !== 'boolean') {
    throw new Error('The generated image has an invalid JSX element.');
  }
  const insertionPoint = openingElement.end - (openingElement.selfClosing ? 2 : 1);
  return {
    start: insertionPoint,
    end: insertionPoint,
    text: ` source={{ uri: ${JSON.stringify(imageUrl)} }}`,
  };
}

function applyEdits(source: string, edits: SourceEdit[]) {
  const ordered = edits.sort((left, right) => right.start - left.start || right.end - left.end);
  let previousStart = source.length + 1;
  let result = source;
  for (const edit of ordered) {
    if (edit.end > previousStart) throw new Error('Inline overrides overlap in the generated screen.');
    result = `${result.slice(0, edit.start)}${edit.text}${result.slice(edit.end)}`;
    previousStart = edit.start;
  }
  return result;
}

export function applyExpoPreviewOverrides(
  source: string,
  screenId: string,
  overrides: ScreenElementOverrides[string] | undefined,
) {
  if (!overrides || !Object.keys(overrides).length) return source;
  const ast = parse(source, { sourceType: 'module', plugins: ['typescript', 'jsx'] });
  const edits: SourceEdit[] = [];
  const overrideEntries = new Map(
    Object.entries(overrides).map(([elementId, value]) => [`${screenId}.${elementId}`, value]),
  );

  visitAst(ast, (node) => {
    if (node.type !== 'JSXElement' || !isAstNode(node.openingElement)) return;
    const testId = getStaticTestId(node);
    const elementOverrides = testId ? overrideEntries.get(testId) : undefined;
    if (!testId || !elementOverrides) return;

    const styleObject = makeStyleObject(elementOverrides);
    if (styleObject) edits.push(addStyleEdit(source, node, styleObject));
    if (elementOverrides.text !== undefined) {
      const edit = textEditFor(node, elementOverrides.text, testId);
      if (edit) edits.push(edit);
    }
    if (elementOverrides.imageUrl !== undefined) {
      edits.push(imageSourceEdit(node, elementOverrides.imageUrl));
    }
  });

  return applyEdits(source, edits);
}

export function applyExpoPreviewFileOverrides(
  files: WorkspaceProjectFile[],
  screens: GeneratedScreen[],
  overrides: ScreenElementOverrides | undefined,
) {
  const screensById = new Map(screens.map((screen) => [screen.id, screen]));
  return files.map((file) => {
    if (!file.screenId || !file.content) return file;
    const screen = screensById.get(file.screenId);
    if (!screen) return file;
    return {
      ...file,
      content: applyExpoPreviewOverrides(file.content, screen.id, overrides?.[screen.id]),
    };
  });
}
