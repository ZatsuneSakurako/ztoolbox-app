import {EventEmitter} from "node:events";
import * as fs from "node:fs";
import * as path from "node:path";
import debounce from "lodash.debounce";

import {ISettings, PrimitivesValues, RandomJsonData, SettingConfig, SettingsConfig} from "./bo/settings.js";
import {app} from "electron";
import {JsonSerialize} from "./JsonSerialize.js";
import {Dict} from "../browserViews/js/bo/Dict.js";

const settingsConfig : SettingsConfig = (await import("../browserViews/js/settings/settings.js")).default;

type DebouncedFunc<T extends (...args: any) => any> = ReturnType<typeof debounce<T>>;



export const defaultStorageFilename = '/settings.json';
export const storageDirKey = 'storageDir';
export const websitesData = 'websitesData';
export const websitesDataLastRefresh = 'websitesDataLastRefresh';
export const keysStoredInApp = Object.freeze([storageDirKey, websitesData, websitesDataLastRefresh]);
export class Settings extends EventEmitter implements ISettings {
	readonly #defaultStorageDir: string;
	storageDir:string;
	#cache:Map<string,RandomJsonData>|undefined;
	readonly #debouncedSaved: DebouncedFunc<(storageDir: string, data: Dict<RandomJsonData>) => void>;

	/**
	 * @inheritDoc
	 */
	private constructor() {
		super();

		this.#defaultStorageDir = path.normalize(app.getPath('userData'));

		const _storagePath = Settings.#loadFile(this.#defaultStoragePath)?.get(storageDirKey);
		this.storageDir = typeof _storagePath === 'string' && _storagePath.length > 0 ? _storagePath: this.#defaultStorageDir;

		this.#load();
		this.#debouncedSaved = debounce((storageDir:string, data:Dict<RandomJsonData>) => {
			const clonedData:Dict<RandomJsonData> = JSON.parse(JSON.stringify(data));

			let newStorageDir = data[storageDirKey];
			if (typeof newStorageDir === 'string' && newStorageDir.length === 0) {
				newStorageDir = clonedData[storageDirKey] = undefined;
			}
			if (typeof newStorageDir === 'string' || newStorageDir === undefined) {
				if (newStorageDir && newStorageDir !== this.storageDir) {
					const newData = Settings.#loadFile(path.normalize(`${newStorageDir}/${defaultStorageFilename}`));
					if (newData) {
						for (let [prefId, value] of newData) {
							clonedData[prefId] = value;
						}
					}
				}
				storageDir = newStorageDir ?? this.#defaultStorageDir;
			}



			if (storageDir !== this.#defaultStorageDir) {
				const dataInApp:RandomJsonData = {};

				if (clonedData) {
					for (let key of keysStoredInApp) {
						const value = clonedData[key];
						if (!!value) {
							dataInApp[key] = value;
							delete clonedData[key];
						}
					}
				}

				Settings.#saveFile(path.normalize(this.#defaultStoragePath), dataInApp);
			}

			const result = Settings.#saveFile(path.normalize(`${storageDir}/${defaultStorageFilename}`), clonedData);
			if (result) {
				this.#cache = undefined;
				if (this.storageDir !== storageDir) {
					this.storageDir = storageDir;
				}
			}
		}, 250, {
			maxWait: 1000
		});
	}



	static #instance:Settings|null = null;
	static get instance() {
		this.#instance = this.#instance ?? new Settings();
		return this.#instance;
	}

	get #defaultStoragePath(): string {
		return path.normalize(`${this.#defaultStorageDir}${defaultStorageFilename}`);
	}
	get storagePath() {
		return path.normalize(`${this.storageDir}/${defaultStorageFilename}`);
	}



	static #loadFile(filePath:string):Map<string, RandomJsonData>|null {
		let data:RandomJsonData = null;
		try {
			data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
		} catch (e) {
			console.error(e);
		}

		if (!data || typeof data !== 'object' || Array.isArray(data)) {
			return null;
		}

		let output = new Map<string, RandomJsonData>();

		delete data.shortcutsWindow;
		for (let [settingsKey, value] of Object.entries(data)) {
			if (value !== undefined) {
				output.set(settingsKey, value);
			}
		}

		return output;
	}

	/**
	 *
	 * @param storagePath
	 * @param data
	 * @return Saved with no error and content changed
	 */
	static #saveFile(storagePath:string, data:RandomJsonData):boolean {
		let currentContent:Buffer|undefined = undefined,
			stringifiedNewContent:string|undefined = undefined;
		try {
			currentContent = fs.readFileSync(storagePath, null);
		} catch (e) {
			console.error(e);
		}
		try {
			stringifiedNewContent = JSON.stringify(data, null, "\t");
		} catch (e) {
			console.error(e);
			return false;
		}

		if (currentContent !== undefined && currentContent.equals(Buffer.from(stringifiedNewContent))) {
			console.log(`File content unchanged, skipped (${JSON.stringify(storagePath)})`);
			return false;
		}

		try {
			fs.writeFileSync(storagePath, stringifiedNewContent, 'utf8');
			return true;
		} catch (e) {
			console.error(e);
			return false;
		}
	}

	#load():Map<string, RandomJsonData> {
		if (this.#cache !== undefined) {
			return this.#cache;
		}

		const output = Settings.#loadFile(this.storagePath ?? this.#defaultStoragePath)
			??
			new Map<string, RandomJsonData>()
		;

		if (this.storagePath !== this.#defaultStoragePath) {
			// Settings to store in the app data if another storage path specified
			const data = Settings.#loadFile(this.#defaultStoragePath);
			for (let [key, value] of data ?? new Map()) {
				if (output.has(key)) continue; // avoid overriding data in output map
				output.set(key, value);
			}
		}

		this.#cache = output;
		setTimeout(() => {
			this.#cache = undefined;
		});
		return output;
	}

	#save() {
		this.#debouncedSaved(this.storagePath, this.toJSON());
	}

	get(key: string, useDefault: boolean = false): RandomJsonData | undefined {
		const value = this.#load().get(key);
		if (value === undefined && useDefault) {
			return this.getDefaultValue(key);
		}
		return value;
	}

	has(key: string): boolean {
		const cache = this.#load();
		return cache.has(key);
	}

	getSettingConfig(key:string):SettingConfig|undefined {
		return settingsConfig[key];
	}

	getSettingConfigs():SettingsConfig|undefined {
		return settingsConfig;
	}

	getDefaultValue(key: string): RandomJsonData | undefined {
		const settingConf = this.getSettingConfig(key);
		if (!settingConf) return;
		return settingConf.value;
	}

	getArray(key: string, useDefault: boolean = true): PrimitivesValues[] | undefined {
		let value = this.get(key, useDefault);
		if (value === undefined) return;

		if (!Array.isArray(value)) {
			throw new Error('TYPE_ERROR');
		}

		return value;
	}

	getString(key: string, useDefault: boolean = true): string | undefined {
		let value = this.get(key, useDefault);
		if (value === undefined) return;

		if (typeof value !== 'string') {
			throw new Error('TYPE_ERROR');
		}

		return value;
	}

	getNumber(key: string, useDefault: boolean = true): number | undefined {
		let value = this.get(key, useDefault);
		if (value === undefined) return;

		if (typeof value !== 'number') {
			throw new Error('TYPE_ERROR')
		}

		return value;
	}

	getBoolean(key: string, useDefault: boolean = true): boolean | undefined {
		let value = this.get(key, useDefault);
		if (value === undefined) return;

		if (typeof value !== 'boolean') {
			throw new Error('TYPE_ERROR')
		}

		return value;
	}

	getDate(key: string, useDefault: boolean = true): Date | undefined {
		let value = this.get(key, useDefault);
		if (value === undefined) return;

		if (typeof value !== 'string') {
			throw new Error('TYPE_ERROR')
		}

		return new Date(value);
	}

	getObject<T extends object>(key: string, useDefault: boolean = true):T | undefined {
		let value : any = this.get(key, useDefault);
		if (value === undefined) return;

		if (typeof value !== 'object') {
			throw new Error('TYPE_ERROR')
		}

		return value;
	}

	set<T extends object>(key:string, value:Date|RandomJsonData|JsonSerialize<T>|Dict<JsonSerialize<T>>):this {
		let _value:any|undefined = value instanceof JsonSerialize ?
			value.toJSON()
			:
			value
		;
		if (key === storageDirKey && typeof _value === 'string') {
			if (_value.length === 0 || (_value.length > 0 && !fs.existsSync(_value))) {
				_value = undefined;
			}
		}

		const cache = this.#load();
		const oldValue = cache.get(key);
		if (_value !== undefined) {
			cache.set(key, _value);
		} else {
			cache.delete(key);
		}
		this.emit('change', key, oldValue, _value);
		this.#save();

		return this;
	}

	setDict<T extends object>(key:string, value:Dict<JsonSerialize<T>>):this {
		return this.set(key, value);
	}

	delete(key:string):boolean {
		const cache = this.#load(),
			oldValue = cache.get(key),
			result = cache.delete(key)
		;

		this.emit('change', key, oldValue, undefined);
		this.#save();

		return result;
	}

	/**
	 * @inheritDoc
	 */
	clear() {
		const cache = this.#load();
		cache.clear();
		this.emit('clear');
		this.#save();
	}

	forEach(callbackFn: (value:RandomJsonData, key: string, map: Map<string, RandomJsonData>) => void, thisArg?: any) {
		const cache = this.#load();
		cache.forEach(callbackFn, thisArg);
	}

	toJSON():Dict<RandomJsonData> {
		const json:Dict<RandomJsonData> = {};

		this.forEach((value:RandomJsonData, key:string) => {
			json[key] = value;
		});

		return json;
	}


	get [Symbol.toStringTag](): string {
		return 'Settings';
	}
	get size(): number {
		const cache = this.#load();
		return cache.size;
	}
	[Symbol.iterator](): MapIterator<[string,RandomJsonData]> {
		const cache = this.#load();
		return cache[Symbol.iterator]();
	}
	entries(): MapIterator<[string,RandomJsonData]> {
		const cache = this.#load();
		return cache.entries();
	}
	keys(): MapIterator<string> {
		const cache = this.#load();
		return cache.keys();
	}
	values(): MapIterator<RandomJsonData> {
		const cache = this.#load();
		return cache.values();
	}
	getOrInsert(key: string, value: RandomJsonData): RandomJsonData {
		let result = this.get(key);
		if (result === undefined) {
			result = value;
			this.set(key, value);
		}
		return result;
	}
	getOrInsertComputed(key: string, factory: (key: string) => RandomJsonData): RandomJsonData {
		let result = this.get(key);
		if (result === undefined) {
			result = factory(key);
			this.set(key, result);
		}
		return result;
	}
}

export const settings = Settings.instance;
