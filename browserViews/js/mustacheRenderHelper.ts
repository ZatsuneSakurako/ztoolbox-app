import Mustache from "mustache";

const templates = new Map<string, string>();
async function lazyLoadWsClientTemplate(templateName:string) {
	let template = templates.get(templateName);
	if (!template) {
		try {
			template = await (await fetch(`./${templateName}.mustache`)).text();
			templates.set(templateName, template);
		} catch (e) {
			console.error(e);
		}
	}
	if (!template) throw new Error(`COULD_NOT_LOAD ${JSON.stringify(templateName)}`);
	Mustache.parse(template);
	return template;
}

/**
 * @param templateName
 * @param data
 */
export async function mustacheRender<T>(templateName: string, data: T): Promise<HTMLCollection> {
	const string = Mustache.render(await lazyLoadWsClientTemplate(templateName), data);
	const parser = new DOMParser();
	return parser.parseFromString(string, 'text/html').body.children;
}
