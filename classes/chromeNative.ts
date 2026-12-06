import {
	ClientToServerEvents,
	IChromeExtensionData,
	InterServerEvents,
	preferenceData,
	ResponseCallback,
	ServerToClientEvents,
	SocketData,
} from "./bo/chromeNative.js";
import {RemoteSocket, Server, Socket} from "socket.io";
import "../src/websitesData/refreshWebsitesData.js";
import {settings} from "./Settings.js";
import Fastify, {FastifyInstance} from "fastify";
import * as fs from "node:fs";
import {errorToString} from "../src/errorToString.js";
import {IUserscriptJson} from "./bo/userscript.js";
import {Userscript} from "../src/userScript/Userscript.js";


export type socket = Socket<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>;
export type remoteSocket = RemoteSocket<ServerToClientEvents, SocketData>;
export const fastifyApp: FastifyInstance = Fastify({ logger: true }),
	io = new Server<ClientToServerEvents, ServerToClientEvents, InterServerEvents, SocketData>(fastifyApp.server, {
		maxHttpBufferSize: 32 * 1024 * 1024, // ~32M
	});


/*
	await chrome.storage.local.set({
		chrome_native_token: 'VGWm4VnMVm72oIIEsaOd97GXNU6_Vg3Rv67za8Fzal9aAWNVUb1AWfAKktIu922c'
	});
 */
io.use((socket, next) => {
	const token = socket.handshake.query.token;
	if (!token || token !== 'VGWm4VnMVm72oIIEsaOd97GXNU6_Vg3Rv67za8Fzal9aAWNVUb1AWfAKktIu922c') {
		next(new Error("invalid"));
	} else {
		next();
	}
});

io.on("connection", (socket: socket) => {
	console.dir(socket.request.headers["user-agent"]);

	socket.emit('ws open', {
		error: false,
		result: {
			connected: "z-toolbox"
		}
	});

	socket.on('getPreference', function (id:string, cb) {
		cb({
			error: false,
			result: {
				id,
				value: settings.get(id)
			}
		});
	});

	socket.on('getPreferences', function (ids:string[], cb) {
		if (ids.length === 0) {
			for (let [id, config] of Object.entries(settings.getSettingConfigs() ?? [])) {
				if (!config) continue;

				if (config.group && webExtensionSettingsGroups.has(config.group)) {
					ids.push(id);
				}
			}
		}
		cb({
			error: false,
			result: ids.map(id => {
				return {
					id,
					value: settings.get(id)
				}
			})
		});
	});

	socket.on('ping', function (cb) {
		cb({ error: false, result: 'pong' });
	});

	socket.on('updateSocketData', function (data) {
		if ('browserName' in data && data.browserName !== undefined) {
			socket.data.browserName = data.browserName;
		}
		if ('extensionId' in data && data.extensionId !== undefined) {
			socket.data.extensionId = data.extensionId;
		}
		if ('userAgent' in data && data.userAgent !== undefined) {
			socket.data.userAgent = data.userAgent;
		}
		if ('tabData' in data) {
			socket.data.tabData = data.tabData;

			if (typeof socket.data.tabData?.url === 'string') {
				let url:URL|undefined = undefined;
				try {
					url = new URL(socket.data.tabData?.url)
				} catch (e) {
					console.error(e);
				}

				if (url && ['chrome:', 'moz-extension:', 'edge:'].includes(url.protocol)) {
					socket.data.tabData.url = undefined;
					socket.data.tabData.domain = undefined;
				}
			}
		}

		sendToExtensionSocketsData()
			.catch(console.error);
	});

	socket.on('disconnect', (reason, description) => {
		console.log('Socket disconnected', reason, description);

		sendToExtensionSocketsData()
			.catch(console.error);
	})

	socket.on('openUrl', async function (socketId:string, url: string, cb: ResponseCallback<boolean>) {
		const sockets = await io.fetchSockets();
		let targetSocket: RemoteSocket<ServerToClientEvents, SocketData>|null = null;
		for (let client of sockets) {
			if (client.id === socketId) {
				targetSocket = client;
				break;
			}
		}

		if (!targetSocket) {
			cb({ error: true });
			return;
		}

		targetSocket.emit('openUrl', url, function (response) {
			if (response.error === false) {
				cb({
					error: false,
					result: response.result
				});
			} else {
				cb({ error: true });
			}
		});
	});

	socket.on('getUserscripts', async function (cb) {
		const userscriptsPath = Userscript.userscriptsPath;
		if (!fs.existsSync(userscriptsPath)) {
			cb({
				error: false,
				result: [],
			})
			return;
		}

		const logs: string[] = [];
		try {
			const userscripts = Userscript.search(userscriptsPath),
				result: IUserscriptJson[] = [];

			if (userscripts.ignoredFiles.length > 0) {
				logs.push('Ignored files : \n- ' + userscripts.ignoredFiles.join('\n- '));
			}

			for (let userscript of userscripts.userscripts) {
				await userscript.processContent();
				result.push(userscript.toJSON());
			}

			cb({
				error: false,
				result,
			})
		} catch (e) {
			logs.push(errorToString(e));
			console.error(e);
			cb({ error: true });
		}
		if (logs.length) {
			socket.emit('log', '[UserScripts] ' + logs.join('\n'));
		}
	});
});

export function ping(socket: socket): Promise<'pong'> {
	return new Promise((resolve, reject) => {
		socket.emit('ping', function (response) {
			if (response.error === false) {
				resolve(response.result);
			} else {
				reject('Error : ' + response.error);
			}
		});
	});
}

export const webExtensionSettingsGroups = new Set<string>(['theme']);
export async function onSettingUpdate(id: string, oldValue: preferenceData['value'], newValue: preferenceData['value']): Promise<void> {
	const settingConfig = settings.getSettingConfig(id);
	if (settingConfig && (!settingConfig.group || !webExtensionSettingsGroups.has(settingConfig.group))) {
		/**
		 * Not web extension settings,
		 * not sending it to sockets
 		 */
		return;
	}

	const sockets = await io.fetchSockets();
	for (let socket of sockets) {
		socket.emit('onSettingUpdate', {
			id,
			oldValue,
			newValue
		});
	}
}

export async function sendToExtensionSocketsData(): Promise<void> {
	const sockets = await io.fetchSockets();

	const data: Record<string, IChromeExtensionData & { id:string }> = {};
	for (let socket of sockets) {
		data[socket.id] = {
			id: socket.id,
			browserName: socket.data.browserName,
			extensionId: socket.data.extensionId,
			userAgent: socket.data.userAgent,
			tabData: socket.data.tabData
		};
	}

	for (let socket of sockets) {
		socket.emit('onUpdateSocketsData', data);
	}
}
