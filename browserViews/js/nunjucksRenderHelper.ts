import {BridgedWindow} from "./bo/bridgedWindow.js";

declare var window : BridgedWindow;

interface IRenderOutputTypes {
	'string': string
	'document': Document
	'head': HTMLHeadElement
	'body': HTMLElement
	'bodyElements': HTMLCollection
}
export async function nunjucksRender<T>(templateName: string, data: T): Promise<IRenderOutputTypes['bodyElements']> {
	const string = await window.znmApi.nunjucksRender(templateName, data);
	const parser = new DOMParser(),
		doc = parser.parseFromString(string, 'text/html');
	return doc.body.children;
}
