import {
	BadRequestException,
	Injectable,
	ServiceUnavailableException,
} from '@nestjs/common';
import { GoogleGenAI } from '@google/genai';
import { v4 as uuidv4 } from 'uuid';
import { CloudStorageService } from '../../common/services/cloud-storage.service';
import { SubscriptionsService } from '../subscriptions/subscriptions.service';

@Injectable()
export class AiService {
	constructor(
		private readonly subscriptionsService: SubscriptionsService,
		private readonly cloudStorageService: CloudStorageService,
	) {}

	isConfigured(): boolean {
		return Boolean(process.env.GEMINI_API_KEY);
	}

	private getApiKey(): string {
		let raw = (process.env.GEMINI_API_KEY || '').trim().replace(/^["']|["']$/g, '');
		if (!raw || raw.startsWith('export ')) {
			try {
				const fs = require('fs');
				const path = require('path');
				const dotenv = require('dotenv');
				const envPath = path.resolve(process.cwd(), '.env');
				if (fs.existsSync(envPath)) {
					const parsed = dotenv.parse(fs.readFileSync(envPath));
					if (parsed?.GEMINI_API_KEY) {
						raw = String(parsed.GEMINI_API_KEY).trim().replace(/^["']|["']$/g, '');
					}
				}
			} catch (_) {
				// ignore fallback error
			}
		}
		const key = raw;
		if (!key) {
			throw new ServiceUnavailableException({
				code: 'AI_NOT_CONFIGURED',
				message:
					'El servicio de IA no está configurado en el servidor (falta GEMINI_API_KEY).',
			});
		}
		return key;
	}

	private getTextModel(): string {
		return process.env.GEMINI_TEXT_MODEL || 'gemini-3.6-flash';
	}

	private getImageModel(): string {
		return process.env.GEMINI_IMAGE_MODEL || 'gemini-3.1-flash-image';
	}

	private getGenAiClient(): GoogleGenAI {
		const apiKey = this.getApiKey();
		if (apiKey.startsWith('AQ.')) {
			return new GoogleGenAI({ vertexai: true, apiKey });
		}
		return new GoogleGenAI({ apiKey });
	}

	private isEnglishClass(areaName?: string, topic?: string): boolean {
		const text = `${areaName || ''} ${topic || ''}`;
		return /\b(ingl[eé]s|english|foreign\s+language|idioma\s+extranjero|biling[uü]ismo)\b/i.test(
			text,
		);
	}

	private async callGeminiText(
		prompt: string,
		expectJson = false,
		allowEnglish = false,
	): Promise<string> {
		const ai = this.getGenAiClient();
		const model = this.getTextModel();
		const systemInstruction = allowEnglish
			? 'Eres un docente experto en enseñanza de inglés en Colombia. Puedes incluir ejemplos, vocabulario y actividades en inglés cuando sea pertinente para la clase de inglés, manteniendo las instrucciones y estructura pedagógica claras.'
			: 'Eres un docente colombiano experto. Redacta TODO el contenido estrictamente en español neutro y académico. Está PROHIBIDO mezclar palabras, conectores, términos pedagógicos o expresiones en inglés (por ejemplo, nunca uses "supported", "Exit Ticket", "feedback", "roleplay", "worksheet", "warm-up", "brainstorming"; usa siempre sus equivalentes naturales en español como "apoyada", "tiquete de salida", "retroalimentación", "juego de roles", "taller", "activación", "lluvia de ideas").';

		const config: Record<string, any> = {
			systemInstruction,
			...(expectJson ? { responseMimeType: 'application/json' } : {}),
		};

		try {
			const response = await ai.models.generateContent({
				model,
				contents: prompt,
				config,
			});
			const text = String(response?.text || '').trim();
			if (!text) {
				throw new BadRequestException('La IA devolvió una respuesta vacía.');
			}
			return text;
		} catch (err: any) {
			if (err instanceof BadRequestException) throw err;
			let msg = err?.message || 'Error generando respuesta con Gemini.';
			try {
				const parsed = JSON.parse(msg);
				if (parsed?.error?.message) msg = parsed.error.message;
			} catch (_) {
				// keep original message
			}
			throw new BadRequestException(msg);
		}
	}

	async getStatus(instituteId: number) {
		const entitlements = await this.subscriptionsService.getEntitlements(instituteId);
		return {
			configured: this.isConfigured(),
			entitlements,
		};
	}

	async generateMaterialText(
		instituteId: number,
		dto: {
			type: string;
			topic: string;
			title?: string;
			courseName?: string;
			gradeLevel?: string;
			areaName?: string;
			extraInstructions?: string;
		},
	) {
		const type = String(dto.type || '').toUpperCase();
		if (type !== 'TEXT_RICH' && type !== 'TEXT_SHORT') {
			throw new BadRequestException(
				'Solo se permite generar textos cortos (TEXT_SHORT) o lecturas (TEXT_RICH) con IA. Nunca videos ni PDF.',
			);
		}
		const topic = String(dto.topic || dto.title || '').trim();
		if (!topic) {
			throw new BadRequestException('Indica el tema o título para generar el material.');
		}

		await this.subscriptionsService.assertAiCreditsAvailable(instituteId, 1);

		const gradeInfo = dto.gradeLevel || dto.courseName || '';
		const contextParts = [
			gradeInfo ? `Grado/Curso: ${gradeInfo}` : '',
			dto.areaName ? `Asignatura/Área: ${dto.areaName}` : '',
		].filter(Boolean);
		const contextStr = contextParts.length ? ` (${contextParts.join(' | ')})` : '';

		const needsTitle = !String(dto.title || '').trim();
		const prompt =
			type === 'TEXT_SHORT'
				? `Eres un docente experto en Colombia. Responde SIEMPRE en idioma español, adaptado al nivel escolar indicado${contextStr}.
${needsTitle ? 'Devuelve un JSON válido con exactamente {"title": "...", "content": "..."} donde "title" sea un título corto y claro (máximo 8 palabras) acorde a las instrucciones y "content" sea' : 'Redacta'} un texto corto, claro y didáctico (máximo 140 palabras, texto plano sin etiquetas HTML) sobre: "${topic}".${dto.extraInstructions && dto.extraInstructions !== topic ? ` Indicaciones adicionales: ${dto.extraInstructions}.` : ''}`
				: `Eres un docente experto en Colombia. Responde SIEMPRE en idioma español, adaptado al nivel escolar indicado${contextStr}.
${needsTitle ? 'Devuelve un JSON válido con exactamente {"title": "...", "content": "..."} donde "title" sea un título corto y claro (máximo 8 palabras) acorde a las instrucciones y "content" sea' : 'Redacta'} una lectura educativa completa, clara y con ejemplos prácticos en HTML limpio (usa <h2>, <h3>, <p>, <ul>, <li>, <strong>; sin <html> ni <body> ni bloques markdown) sobre: "${topic}".${dto.extraInstructions && dto.extraInstructions !== topic ? ` Indicaciones adicionales: ${dto.extraInstructions}.` : ''}`;

		const allowEnglish = this.isEnglishClass(dto.areaName, topic);
		const raw = await this.callGeminiText(prompt, needsTitle, allowEnglish);
		let generatedTitle = String(dto.title || '').trim();
		let rawContent = raw;

		if (needsTitle) {
			try {
				const parsed = JSON.parse(
					raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim(),
				);
				if (parsed?.title) generatedTitle = String(parsed.title).trim();
				if (parsed?.content) rawContent = String(parsed.content);
			} catch (_) {
				// Fallback si no vino JSON válido
				generatedTitle = topic.slice(0, 60);
			}
		}

		const content =
			type === 'TEXT_RICH'
				? rawContent.replace(/^```html\s*/i, '').replace(/```$/i, '').trim()
				: rawContent.replace(/<[^>]+>/g, '').trim();

		const entitlements = await this.subscriptionsService.consumeAiCredits(
			instituteId,
			1,
		);
		return { type, title: generatedTitle, content, entitlements };
	}

	async generateImage(
		instituteId: number,
		dto: { prompt: string; context?: string },
	) {
		const userPrompt = String(dto.prompt || '').trim();
		if (!userPrompt) {
			throw new BadRequestException('Describe la imagen educativa que deseas generar.');
		}

		const IMAGE_COST = 4;
		await this.subscriptionsService.assertAiCreditsAvailable(instituteId, IMAGE_COST);

		const ai = this.getGenAiClient();
		const model = this.getImageModel();
		const finalPrompt = `Ilustración educativa clara, limpia y apta para estudiantes escolares, sin texto ilegible: ${userPrompt}${dto.context ? `. Contexto: ${dto.context}` : ''}`;

		let imageBase64 = '';
		let mimeType = 'image/png';

		if (model.startsWith('imagen-')) {
			try {
				const imgResp: any = await ai.models.generateImages({
					model,
					prompt: finalPrompt,
					config: { numberOfImages: 1 },
				});
				const first = imgResp?.generatedImages?.[0]?.image;
				imageBase64 = first?.imageBytes || '';
				mimeType = first?.mimeType || 'image/png';
			} catch (_) {
				// Fallback a modelo multimodal Gemini Image
			}
		}

		if (!imageBase64) {
			try {
				const multimodalModel = model.startsWith('imagen-')
					? process.env.GEMINI_IMAGE_FALLBACK_MODEL || 'gemini-3.1-flash-image'
					: model;
				const genResp: any = await ai.models.generateContent({
					model: multimodalModel,
					contents: finalPrompt,
					config: { responseModalities: ['TEXT', 'IMAGE'] },
				});
				const parts = genResp?.candidates?.[0]?.content?.parts || [];
				const imgPart = parts.find((p: any) => p?.inlineData?.data);
				imageBase64 = imgPart?.inlineData?.data || '';
				mimeType = imgPart?.inlineData?.mimeType || 'image/png';
			} catch (err: any) {
				let msg = err?.message || 'No se pudo generar la imagen con IA.';
				try {
					const parsed = JSON.parse(msg);
					if (parsed?.error?.message) msg = parsed.error.message;
				} catch (_) {
					// keep original message
				}
				throw new BadRequestException(msg);
			}
		}

		if (!imageBase64) {
			throw new BadRequestException('La IA no devolvió datos de imagen.');
		}

		const ext = mimeType.includes('jpeg') || mimeType.includes('jpg') ? 'jpg' : 'png';
		const fileName = `ia-${uuidv4()}.${ext}`;
		const buffer = Buffer.from(imageBase64, 'base64');

		let cloudRelPath: string | null = null;
		if (this.cloudStorageService.isGcsEnabled()) {
			await this.subscriptionsService.assertStorageQuotaForFile(
				instituteId,
				buffer.length,
			);
			const year = new Date().getFullYear();
			cloudRelPath = `inst_${instituteId}/${year}/materials/${fileName}`;
			await this.cloudStorageService.uploadBuffer(cloudRelPath, buffer, mimeType);
		}

		const entitlements = await this.subscriptionsService.consumeAiCredits(
			instituteId,
			IMAGE_COST,
		);

		return {
			imageBase64,
			mimeType,
			fileName,
			sizeBytes: buffer.length,
			cloudRelPath,
			entitlements,
		};
	}

	async generateActivityInstructions(
		instituteId: number,
		dto: {
			title?: string;
			topic: string;
			courseName?: string;
			gradeLevel?: string;
			areaName?: string;
			existingInstructions?: string;
			mode?: 'generate' | 'improve';
		},
	) {
		const topic = String(dto.topic || dto.title || '').trim();
		if (!topic) {
			throw new BadRequestException('Indica el título o tema de la actividad.');
		}
		await this.subscriptionsService.assertAiCreditsAvailable(instituteId, 1);

		const gradeInfo = dto.gradeLevel || dto.courseName || '';
		const context = [
			gradeInfo ? `Grado/Curso: ${gradeInfo}` : '',
			dto.areaName ? `Asignatura/Área: ${dto.areaName}` : '',
		]
			.filter(Boolean)
			.join(' | ');
		const prompt =
			dto.mode === 'improve' && dto.existingInstructions
				? `Responde SIEMPRE en idioma español. Mejora y organiza estas instrucciones de una actividad escolar usando HTML limpio (<p>, <h3>, <ol>, <ul>, <li>, <strong>; sin <html> ni <body> ni markdown). Actividad: "${topic}".${context ? ` Contexto: ${context}.` : ''}\nInstrucciones actuales:\n${dto.existingInstructions}`
				: `Eres un docente experto en Colombia. Responde SIEMPRE en idioma español, adaptado al nivel escolar indicado. Redacta instrucciones claras paso a paso para los estudiantes sobre la actividad "${topic}"${context ? ` (${context})` : ''}. Incluye objetivo, pasos de realización y criterios básicos de entrega en HTML limpio (<p>, <h3>, <ol>, <ul>, <li>, <strong>; sin <html> ni <body> ni markdown).`;

		const allowEnglish = this.isEnglishClass(dto.areaName, topic);
		const raw = await this.callGeminiText(prompt, false, allowEnglish);
		const html = raw.replace(/^```html\s*/i, '').replace(/```$/i, '').trim();
		const entitlements = await this.subscriptionsService.consumeAiCredits(
			instituteId,
			1,
		);
		return { html, entitlements };
	}

	async generateCriteriaJson(
		instituteId: number,
		dto: {
			topic: string;
			criteriaCount?: number;
			totalScore?: number;
			classifications?: string[];
			activityInstructions?: string;
			lessonTopic?: string;
			courseName?: string;
			gradeLevel?: string;
			areaName?: string;
			extraInstructions?: string;
		},
	) {
		const topic = String(dto.topic || '').trim();
		if (!topic) {
			throw new BadRequestException('Indica el tema o actividad para generar criterios.');
		}
		await this.subscriptionsService.assertAiCreditsAvailable(instituteId, 1);

		const count = Math.min(20, Math.max(1, Number(dto.criteriaCount || 4)));
		const total = Math.max(1, Number(dto.totalScore || 100));
		const gradeInfo = dto.gradeLevel || dto.courseName || '';
		const context = [
			gradeInfo ? `Grado/Curso: ${gradeInfo}` : '',
			dto.areaName ? `Asignatura/Área: ${dto.areaName}` : '',
			dto.lessonTopic ? `Tema de la lección: ${dto.lessonTopic}` : '',
		]
			.filter(Boolean)
			.join(' | ');
		const cleanInstructions = String(dto.activityInstructions || '')
			.replace(/<[^>]+>/g, ' ')
			.replace(/\s+/g, ' ')
			.trim();

		const prompt = `Responde SIEMPRE en idioma español. Genera exactamente un arreglo JSON válido (sin texto adicional) de ${count} criterios de evaluación directamente relacionados con la actividad "${topic}"${context ? ` (${context})` : ''}.
${cleanInstructions ? `Instrucciones de la actividad que deben evaluarse:\n${cleanInstructions}\n` : ''}La suma exacta de "score" de todos los criterios debe ser ${total}.
Cada objeto debe tener exactamente:
- "description": string (criterio concreto y evaluable acorde a la actividad, en español)
- "score": number (puntaje entero positivo)
${dto.extraInstructions ? `Indicaciones adicionales del docente: ${dto.extraInstructions}` : ''}`;

		const allowEnglish = this.isEnglishClass(dto.areaName, topic);
		const raw = await this.callGeminiText(prompt, true, allowEnglish);
		const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
		const entitlements = await this.subscriptionsService.consumeAiCredits(
			instituteId,
			1,
		);
		return { jsonText: cleaned, entitlements };
	}

	async generateQuestionsJson(
		instituteId: number,
		dto: {
			topic: string;
			count?: number;
			questionType?: string;
			gradeLevel?: string;
			example?: string;
			extraInstructions?: string;
		},
	) {
		const topic = String(dto.topic || '').trim();
		if (!topic) {
			throw new BadRequestException('Indica el tema para generar las preguntas.');
		}
		await this.subscriptionsService.assertAiCreditsAvailable(instituteId, 1);

		const count = Math.min(25, Math.max(1, Number(dto.count || 5)));
		const prompt = `Genera exactamente un arreglo JSON válido (sin texto adicional) con ${count} preguntas educativas en español sobre "${topic}".
${dto.gradeLevel ? `Nivel/Grado: ${dto.gradeLevel}.` : ''}
${dto.questionType ? `Tipo de pregunta: ${dto.questionType}.` : ''}
${dto.example ? `Sigue esta estructura de ejemplo:\n${dto.example}` : 'Cada objeto debe tener exactamente: "sentence" (string con el enunciado), "options": [{"sentence": "...", "correct": true/false}] con 4 opciones y exactamente 1 con "correct": true.'}
${dto.extraInstructions ? `Indicaciones adicionales: ${dto.extraInstructions}` : ''}`;

		const allowEnglish = this.isEnglishClass(undefined, topic);
		const raw = await this.callGeminiText(prompt, true, allowEnglish);
		const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
		const entitlements = await this.subscriptionsService.consumeAiCredits(
			instituteId,
			1,
		);
		return { jsonText: cleaned, entitlements };
	}

	async generateLessonPlan(
		instituteId: number,
		dto: {
			lessonTopic?: string;
			courseName?: string;
			gradeLevel?: string;
			areaName?: string;
			duration?: string;
			extraInstructions?: string;
			example?: string;
			fields: Array<{
				id: string;
				label: string;
				type?: string;
				required?: boolean;
				description?: string;
				sectionTitle?: string;
				isObservation?: boolean;
			}>;
		},
	) {
		const fields = Array.isArray(dto.fields) ? dto.fields : [];
		if (!fields.length) {
			throw new BadRequestException(
				'No hay campos en el esquema del planeador para generar.',
			);
		}
		const topic = String(dto.lessonTopic || '').trim();
		const gradeInfo = String(dto.gradeLevel || dto.courseName || '').trim();
		const areaInfo = String(dto.areaName || '').trim();
		if (!topic && !gradeInfo && !areaInfo) {
			throw new BadRequestException(
				'Indica al menos el tema, curso o área de la lección.',
			);
		}

		await this.subscriptionsService.assertAiCreditsAvailable(instituteId, 1);

		const schemaLines = fields
			.map((field) => {
				const parts = [
					`- id "${field.id}"`,
					`etiqueta "${field.label}"`,
					field.sectionTitle ? `sección "${field.sectionTitle}"` : '',
					`tipo: ${field.type === 'date' ? 'fecha YYYY-MM-DD' : field.type === 'long_text' ? 'texto largo' : 'texto corto'}`,
					`obligatorio: ${field.required ? 'sí' : 'no'}`,
					field.description ? `guía: ${field.description}` : '',
					field.isObservation ? 'DEJAR VACÍO ("")' : '',
				].filter(Boolean);
				return parts.join(' · ');
			})
			.join('\n');

		const sampleObj: Record<string, string> = {};
		for (const f of fields) {
			sampleObj[f.id] = f.isObservation
				? ''
				: f.type === 'date'
					? '2026-04-15'
					: `Contenido de ${f.label}`;
		}

		const allowEnglish = this.isEnglishClass(areaInfo, topic);
		const languageRule = allowEnglish
			? '5. El contenido debe ser específico para la clase de inglés (puedes incluir vocabulario o ejemplos en inglés donde corresponda).'
			: '5. TODO el contenido debe estar escrito 100% en español. No mezcles palabras o expresiones en inglés (por ejemplo, no uses "supported", "Exit Ticket", "feedback", etc.).';

		const prompt = `Eres un experto pedagogo y docente de aula. Responde SIEMPRE en idioma español.
Diseña el contenido del planeador de clase para la lección "${topic || 'lección general'}".
- Grado / Curso: ${gradeInfo || 'curso correspondiente'}
- Asignatura / Área: ${areaInfo || 'área correspondiente'}
${dto.duration ? `- Duración estimada: ${dto.duration}` : ''}
${dto.extraInstructions ? `- Instrucciones del docente: ${dto.extraInstructions}` : ''}
${dto.example ? `\nUsa como referencia este ejemplo:\n${dto.example}` : ''}

Debes llenar EXACTAMENTE los campos de este esquema:
${schemaLines}

REGLAS ESTRICTAS:
1. Responde ÚNICAMENTE con un objeto JSON válido, sin texto adicional ni bloques markdown.
2. Usa como llaves exactamente los ids de los campos del esquema.
3. No inventes campos nuevos y no omitas los campos obligatorios.
4. En los campos de fecha usa el formato YYYY-MM-DD.
${languageRule}
6. Deja los campos marcados como DEJAR VACÍO con cadena vacía "".

Estructura esperada:
${JSON.stringify(sampleObj, null, 2)}`;

		const raw = await this.callGeminiText(prompt, true, allowEnglish);
		const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
		let parsed: Record<string, any> | null = null;
		try {
			parsed = JSON.parse(cleaned);
		} catch {
			parsed = null;
		}
		const entitlements = await this.subscriptionsService.consumeAiCredits(
			instituteId,
			1,
		);
		return { jsonText: cleaned, data: parsed, entitlements };
	}
}
