import { MigrationInterface, QueryRunner } from 'typeorm';
import { hash } from 'bcryptjs';
import { randomUUID } from 'crypto';
import { Institute } from '../../modules/institutes/institute.entity';
import { Sede } from '../../modules/sedes/sede.entity';
import { User } from '../../modules/users/user.entity';
import { Role } from '../../modules/auth/roles.decorator';
import { Period } from '../../modules/periods/period.entity';
import { Area } from '../../modules/areas/area.entity';
import { Course } from '../../modules/courses/course.entity';
import { EducationGradeLevel } from '../../modules/education-levels/education-grade-level.entity';
import { EnrollmentStatus, UserToCourse } from '../../modules/users/userToCourse.entity';
import { CourseArea } from '../../modules/courses/course-area.entity';
import { CourseAreaTeacher } from '../../modules/courses/course-area-teacher.entity';
import { CourseAreaWeeklyHours } from '../../modules/courses/course-area-weekly-hours.entity';
import { Lesson, LessonType } from '../../modules/lessons/lesson.entity';
import { ContentType, LessonItem } from '../../modules/lesson-items/lesson-item.entity';
import { Quiz } from '../../modules/quizzes/quiz.entity';
import { EvaluationType } from '../../modules/quizzes/dto/evaluation-type.enum';
import { Question } from '../../modules/questions/question.entity';
import { Option } from '../../modules/options/option.entity';
import { Answer } from '../../modules/answers/answer.entity';
import { Activity } from '../../modules/activities/activity.entity';
import { Criterion } from '../../modules/criteria/criterion.entity';
import { StudentCriterionScore } from '../../modules/student-criterion-scores/student-criterion-score.entity';
import { EvaluationStatus, Grade, SubmissionStatus } from '../../modules/grades/grade.entity';

const INSTITUTE_ID = 2;
const ACADEMIC_YEAR = 2026;
const DEFAULT_DOC_TYPE = '0';

const SUBJECTS = [
	{ name: 'Inglés', weeklyHours: 3, teacherFirst: 'Laura', teacherLast: 'Gómez' },
	{ name: 'Español', weeklyHours: 4, teacherFirst: 'Carlos', teacherLast: 'Martínez' },
	{ name: 'Matemáticas', weeklyHours: 5, teacherFirst: 'Ana', teacherLast: 'Rodríguez' },
	{ name: 'Ciencias Naturales', weeklyHours: 4, teacherFirst: 'Jorge', teacherLast: 'López' },
	{ name: 'Ciencias Sociales', weeklyHours: 3, teacherFirst: 'Sofía', teacherLast: 'Hernández' },
	{ name: 'Educación Física', weeklyHours: 2, teacherFirst: 'Andrés', teacherLast: 'Castro' },
];

const FIRST_NAMES = [
	'Mateo', 'Valentina', 'Santiago', 'Sofía', 'Sebastián',
	'Isabella', 'Alejandro', 'Camila', 'Nicolás', 'Lucía',
];

const LAST_NAMES = [
	'Pérez', 'García', 'Rodríguez', 'Martínez', 'López',
	'González', 'Hernández', 'Díaz', 'Torres', 'Ramírez',
];

async function insertChunks<T extends object>(
	queryRunner: QueryRunner,
	entity: new () => T,
	rows: Partial<T>[],
	chunkSize = 50,
): Promise<void> {
	for (let i = 0; i < rows.length; i += chunkSize) {
		const chunk = rows.slice(i, i + chunkSize);
		await queryRunner.manager
			.createQueryBuilder()
			.insert()
			.into(entity)
			.values(chunk as any)
			.execute();
	}
}

function deterministicScore(seed: number, min = 3.2, max = 5.0): number {
	const steps = Math.round((max - min) * 10);
	const offset = (seed * 7 + 3) % (steps + 1);
	return Number((min + offset * 0.1).toFixed(1));
}

export class SeedInstitute2TutorialData1797000000000 implements MigrationInterface {
	name = 'SeedInstitute2TutorialData1797000000000';

	public async up(queryRunner: QueryRunner): Promise<void> {
		const manager = queryRunner.manager;

		const institute = await manager.findOne(Institute, { where: { id: INSTITUTE_ID } });
		if (!institute) {
			throw new Error(`La institución ${INSTITUTE_ID} no existe. No se pueden sembrar los datos.`);
		}

		const existingCourses = await manager.count(Course, {
			where: { institute: { id: INSTITUTE_ID } },
		});
		if (existingCourses > 0) {
			return;
		}

		const passwordHash = await hash('123456', 10);

		// 1. Sede principal para la institución 2
		const sede = await manager.save(Sede, {
			name: 'Principal',
			daneCode: '173870000522',
			institute,
			exist: true,
			syncUuid: randomUUID(),
		});

		// 2. Directivos y administrador
		const staffData: Array<Partial<User>> = [
			{
				name: 'Admin',
				lastName: 'Pandora',
				email: 'admin2@pandora.local',
				code: 2010,
				document: 'ADM201',
				documentType: DEFAULT_DOC_TYPE,
				password: passwordHash,
				rol: Role.Admin,
				exist: true,
				institute,
				syncUuid: randomUUID(),
			},
			{
				name: 'Roberto',
				lastName: 'Mendoza',
				email: 'director2@pandora.local',
				code: 2011,
				document: 'DIR201',
				documentType: DEFAULT_DOC_TYPE,
				password: passwordHash,
				rol: Role.Director,
				exist: true,
				institute,
				syncUuid: randomUUID(),
			},
			{
				name: 'Elena',
				lastName: 'Vargas',
				email: 'coordinador2@pandora.local',
				code: 2012,
				document: 'CRD201',
				documentType: DEFAULT_DOC_TYPE,
				password: passwordHash,
				rol: Role.Coordinator,
				exist: true,
				institute,
				syncUuid: randomUUID(),
			},
		];
		await manager.save(User, staffData);

		// 3. Docentes (1 por asignatura)
		const teachers: User[] = [];
		for (let i = 0; i < SUBJECTS.length; i++) {
			const subj = SUBJECTS[i];
			const docCode = `DOC20${i + 1}`;
			const teacher = await manager.save(User, {
				name: subj.teacherFirst,
				lastName: subj.teacherLast,
				email: `docente20${i + 1}@pandora.local`,
				code: Number(`20${i + 1}`),
				document: docCode,
				documentType: DEFAULT_DOC_TYPE,
				password: passwordHash,
				rol: Role.Teacher,
				exist: true,
				institute,
				syncUuid: randomUUID(),
			});
			teachers.push(teacher);
		}

		// 4. Periodos (3 periodos)
		const periods: Period[] = [];
		for (let p = 1; p <= 3; p++) {
			const period = await manager.save(Period, {
				name: `Periodo ${p}`,
				exist: true,
				institute,
				syncUuid: randomUUID(),
			});
			periods.push(period);
		}

		// 5. Asignaturas básicas (6 áreas)
		const areas: Area[] = [];
		for (const subj of SUBJECTS) {
			const area = await manager.save(Area, {
				name: subj.name,
				institute,
				exist: true,
				syncUuid: randomUUID(),
			});
			areas.push(area);
		}

		// 6. Grados 1 a 11 y sus cursos (101..1101)
		const gradeLevels = await manager.find(EducationGradeLevel);
		const gradeLevelByCode = new Map(gradeLevels.map((g) => [g.code, g]));

		const courses: Course[] = [];
		const studentsByCourse = new Map<number, User[]>();
		const userToCourses: Array<Partial<UserToCourse>> = [];
		const courseAreas: Array<Partial<CourseArea>> = [];
		const courseAreaTeachers: Array<Partial<CourseAreaTeacher>> = [];
		const courseAreaHours: Array<Partial<CourseAreaWeeklyHours>> = [];

		for (let gradeNum = 1; gradeNum <= 11; gradeNum++) {
			const gradeLevel = gradeLevelByCode.get(`G${gradeNum}`);
			if (!gradeLevel) {
				throw new Error(`No se encontró EducationGradeLevel con código G${gradeNum}`);
			}

			const course = await manager.save(Course, {
				name: `${gradeNum}01`,
				institute,
				sede,
				educationGradeLevel: gradeLevel,
				exist: true,
				syncUuid: randomUUID(),
			});
			courses.push(course);

			// Director de curso rotando entre los docentes
			userToCourses.push({
				year: ACADEMIC_YEAR,
				rol: Role.DirectorCurso,
				active: true,
				enrollmentStatus: EnrollmentStatus.MATRICULADO,
				course,
				user: teachers[(gradeNum - 1) % teachers.length],
				syncUuid: randomUUID(),
			});

			// 10 estudiantes por curso
			const studentPayloads: Array<Partial<User>> = [];
			for (let s = 1; s <= 10; s++) {
				const numStr = String(s).padStart(2, '0');
				const gradeStr = String(gradeNum).padStart(2, '0');
				const docCode = `EST2${gradeStr}${numStr}`;
				studentPayloads.push({
					name: FIRST_NAMES[(s - 1) % FIRST_NAMES.length],
					lastName: `${LAST_NAMES[(gradeNum + s - 2) % LAST_NAMES.length]} G${gradeNum}`,
					email: `est2.${gradeStr}.${numStr}@pandora.local`,
					code: Number(`2${gradeStr}${numStr}`),
					document: docCode,
					documentType: DEFAULT_DOC_TYPE,
					password: passwordHash,
					rol: Role.Student,
					exist: true,
					institute,
					syncUuid: randomUUID(),
				});
			}
			const savedStudents = await manager.save(User, studentPayloads);
			studentsByCourse.set(course.id, savedStudents);

			for (const student of savedStudents) {
				userToCourses.push({
					year: ACADEMIC_YEAR,
					rol: Role.Student,
					active: true,
					enrollmentStatus: EnrollmentStatus.MATRICULADO,
					course,
					user: student,
					syncUuid: randomUUID(),
				});
			}

			// Asignar todas las áreas al curso con docente y horas semanales
			for (let aIdx = 0; aIdx < areas.length; aIdx++) {
				const area = areas[aIdx];
				const teacher = teachers[aIdx];
				courseAreas.push({
					course,
					area,
					start_date: new Date(`${ACADEMIC_YEAR}-01-15`),
					active: true,
					syncUuid: randomUUID(),
				});
				courseAreaTeachers.push({
					course,
					area,
					teacher,
					active: true,
					year: ACADEMIC_YEAR,
					syncUuid: randomUUID(),
				});
				courseAreaHours.push({
					course,
					area,
					year: ACADEMIC_YEAR,
					weeklyHours: SUBJECTS[aIdx].weeklyHours,
					syncUuid: randomUUID(),
				});
			}
		}

		await insertChunks(queryRunner, UserToCourse, userToCourses);
		await insertChunks(queryRunner, CourseArea, courseAreas);
		await insertChunks(queryRunner, CourseAreaTeacher, courseAreaTeachers);
		await insertChunks(queryRunner, CourseAreaWeeklyHours, courseAreaHours);

		// 7. Por cada periodo, curso y asignatura: lección, cuestionario (2 preguntas + respuestas + nota),
		//    actividad Ser (sin evidencia + calificación) y actividad Hacer (sin evidencia + calificación).
		const lessonItems: Array<Partial<LessonItem>> = [];
		const optionsToInsert: Array<Partial<Option>> = [];
		const answersToInsert: Array<Partial<Answer>> = [];
		const scoresToInsert: Array<Partial<StudentCriterionScore>> = [];
		const gradesToInsert: Array<Partial<Grade>> = [];

		for (let pIdx = 0; pIdx < periods.length; pIdx++) {
			const period = periods[pIdx];
			const periodDate = new Date(`${ACADEMIC_YEAR}-0${(pIdx + 1) * 2}-15T10:00:00Z`);

			for (let cIdx = 0; cIdx < courses.length; cIdx++) {
				const course = courses[cIdx];
				const students = studentsByCourse.get(course.id) || [];

				for (let aIdx = 0; aIdx < areas.length; aIdx++) {
					const area = areas[aIdx];
					const teacher = teachers[aIdx];

					// Lección
					const lesson = await manager.save(Lesson, {
						topic: `Unidad ${pIdx + 1}: Fundamentos de ${area.name}`,
						year: ACADEMIC_YEAR,
						date: periodDate,
						institute,
						course,
						period,
						area,
						author: teacher,
						exist: true,
						type: LessonType.STANDARD,
						syncUuid: randomUUID(),
					});

					// Cuestionario individual (Saber / knowledge)
					const quiz = await manager.save(Quiz, {
						title: `Cuestionario P${pIdx + 1} - ${area.name}`,
						quizType: 'individual',
						classification: 'knowledge',
						evaluationType: EvaluationType.RELATIVE,
						category: 'regular',
						lesson,
						institute,
						syncUuid: randomUUID(),
					});

					lessonItems.push({
						lesson,
						order: 1,
						contentType: ContentType.QUIZ,
						contentId: quiz.id,
						institute,
						syncUuid: randomUUID(),
					});

					// 2 preguntas iguales en estructura para ahorrar espacio
					const q1 = await manager.save(Question, {
						title: 'Pregunta 1',
						sentence: 'Seleccione la respuesta correcta sobre el tema visto en la lección.',
						quiz,
						institute,
						points: 2.5,
						visible: true,
						available: true,
						exist: true,
						syncUuid: randomUUID(),
					});

					const q2 = await manager.save(Question, {
						title: 'Pregunta 2',
						sentence: 'Identifique el concepto principal aplicado en clase.',
						quiz,
						institute,
						points: 2.5,
						visible: true,
						available: true,
						exist: true,
						syncUuid: randomUUID(),
					});

					const q1OptCorrect = await manager.save(Option, {
						correct: true,
						identifier: 'A',
						sentence: 'Opción A (Correcta)',
						question: q1,
						institute,
						exist: true,
						syncUuid: randomUUID(),
					});
					const q1OptWrong = await manager.save(Option, {
						correct: false,
						identifier: 'B',
						sentence: 'Opción B',
						question: q1,
						institute,
						exist: true,
						syncUuid: randomUUID(),
					});

					const q2OptCorrect = await manager.save(Option, {
						correct: true,
						identifier: 'A',
						sentence: 'Opción A (Correcta)',
						question: q2,
						institute,
						exist: true,
						syncUuid: randomUUID(),
					});
					const q2OptWrong = await manager.save(Option, {
						correct: false,
						identifier: 'B',
						sentence: 'Opción B',
						question: q2,
						institute,
						exist: true,
						syncUuid: randomUUID(),
					});

					for (const [q, idPrefix] of [[q1, 'C'], [q1, 'D'], [q2, 'C'], [q2, 'D']] as const) {
						optionsToInsert.push({
							correct: false,
							identifier: idPrefix,
							sentence: `Opción ${idPrefix}`,
							question: q,
							institute,
							exist: true,
							syncUuid: randomUUID(),
						});
					}

					// Actividad 1: Ser (behavior)
					const actSer = await manager.save(Activity, {
						title: `Actividad Ser P${pIdx + 1} - ${area.name}`,
						instructions: 'Evaluación actitudinal, participación y respeto en clase.',
						classifications: ['behavior'],
						activityType: 'individual',
						isClosed: true,
						lesson,
						institute,
						syncUuid: randomUUID(),
					});

					lessonItems.push({
						lesson,
						order: 2,
						contentType: ContentType.ACTIVITY,
						contentId: actSer.id,
						institute,
						syncUuid: randomUUID(),
					});

					const critSer = await manager.save(Criterion, {
						description: 'Actitud, puntualidad y participación',
						score: 5,
						activity: actSer,
						institute,
						syncUuid: randomUUID(),
					});

					// Actividad 2: Hacer (execution)
					const actHacer = await manager.save(Activity, {
						title: `Actividad Hacer P${pIdx + 1} - ${area.name}`,
						instructions: 'Taller práctico desarrollado en clase.',
						classifications: ['execution'],
						activityType: 'individual',
						isClosed: true,
						lesson,
						institute,
						syncUuid: randomUUID(),
					});

					lessonItems.push({
						lesson,
						order: 3,
						contentType: ContentType.ACTIVITY,
						contentId: actHacer.id,
						institute,
						syncUuid: randomUUID(),
					});

					const critHacer = await manager.save(Criterion, {
						description: 'Desarrollo y aplicación práctica del taller',
						score: 5,
						activity: actHacer,
						institute,
						syncUuid: randomUUID(),
					});

					// Respuestas y calificaciones de los 10 estudiantes
					for (let sIdx = 0; sIdx < students.length; sIdx++) {
						const student = students[sIdx];
						const seed = (pIdx + 1) * 100 + (cIdx + 1) * 10 + aIdx * 3 + sIdx;

						// Cuestionario: 80% acierta ambas (5.0), 20% acierta 1 (2.5)
						const q2Correct = seed % 5 !== 0;
						const quizGrade = q2Correct ? 5.0 : 2.5;

						answersToInsert.push(
							{
								option: q1OptCorrect,
								question: q1,
								quiz,
								institute,
								group: null as any,
								user: student,
								points: 2.5,
								exist: true,
								syncUuid: randomUUID(),
							},
							{
								option: q2Correct ? q2OptCorrect : q2OptWrong,
								question: q2,
								quiz,
								institute,
								group: null as any,
								user: student,
								points: q2Correct ? 2.5 : 0,
								exist: true,
								syncUuid: randomUUID(),
							},
						);

						gradesToInsert.push({
							user: student,
							gradableId: quiz.id,
							gradableType: 'quiz',
							gradeType: 'regular',
							classification: 'knowledge',
							period,
							grade: quizGrade,
							submissionStatus: SubmissionStatus.SUBMITTED,
							evaluationStatus: EvaluationStatus.GRADED,
							institute,
							exist: true,
							syncUuid: randomUUID(),
						});

						// Actividad Ser
						const serScore = deterministicScore(seed + 1, 3.2, 5.0);
						scoresToInsert.push({
							score: serScore,
							student,
							activity: actSer,
							criterion: critSer,
							gradedBy: teacher,
							gradedAt: periodDate,
							institute,
							syncUuid: randomUUID(),
						});
						gradesToInsert.push({
							user: student,
							gradableId: actSer.id,
							gradableType: 'activity',
							gradeType: 'regular',
							classification: 'behavior',
							period,
							grade: serScore,
							submissionStatus: SubmissionStatus.SUBMITTED,
							evaluationStatus: EvaluationStatus.GRADED,
							institute,
							exist: true,
							syncUuid: randomUUID(),
						});

						// Actividad Hacer
						const hacerScore = deterministicScore(seed + 2, 3.0, 5.0);
						scoresToInsert.push({
							score: hacerScore,
							student,
							activity: actHacer,
							criterion: critHacer,
							gradedBy: teacher,
							gradedAt: periodDate,
							institute,
							syncUuid: randomUUID(),
						});
						gradesToInsert.push({
							user: student,
							gradableId: actHacer.id,
							gradableType: 'activity',
							gradeType: 'regular',
							classification: 'execution',
							period,
							grade: hacerScore,
							submissionStatus: SubmissionStatus.SUBMITTED,
							evaluationStatus: EvaluationStatus.GRADED,
							institute,
							exist: true,
							syncUuid: randomUUID(),
						});
					}
				}
			}
		}

		await insertChunks(queryRunner, LessonItem, lessonItems);
		await insertChunks(queryRunner, Option, optionsToInsert);
		await insertChunks(queryRunner, Answer, answersToInsert);
		await insertChunks(queryRunner, StudentCriterionScore, scoresToInsert);
		await insertChunks(queryRunner, Grade, gradesToInsert);
	}

	public async down(queryRunner: QueryRunner): Promise<void> {
		const tablesByInstituteId = [
			'grade',
			'student_criterion_scores',
			'criteria',
			'activities',
			'answer',
			'option',
			'question',
			'quizzes',
			'lesson_items',
			'lesson',
		];

		for (const table of tablesByInstituteId) {
			await queryRunner.query(`DELETE FROM "${table}" WHERE "instituteId" = ${INSTITUTE_ID}`);
		}

		await queryRunner.query(
			`DELETE FROM "course_area_weekly_hours" WHERE "courseId" IN (SELECT id FROM "course" WHERE "instituteId" = ${INSTITUTE_ID})`,
		);
		await queryRunner.query(
			`DELETE FROM "course_area_teacher" WHERE "courseId" IN (SELECT id FROM "course" WHERE "instituteId" = ${INSTITUTE_ID})`,
		);
		await queryRunner.query(
			`DELETE FROM "course_area" WHERE "course_id" IN (SELECT id FROM "course" WHERE "instituteId" = ${INSTITUTE_ID})`,
		);
		await queryRunner.query(
			`DELETE FROM "user_to_course" WHERE "courseId" IN (SELECT id FROM "course" WHERE "instituteId" = ${INSTITUTE_ID})`,
		);
		await queryRunner.query(`DELETE FROM "course" WHERE "instituteId" = ${INSTITUTE_ID}`);
		await queryRunner.query(`DELETE FROM "area" WHERE "instituteId" = ${INSTITUTE_ID}`);
		await queryRunner.query(`DELETE FROM "period" WHERE "instituteId" = ${INSTITUTE_ID}`);
		await queryRunner.query(`DELETE FROM "user" WHERE "instituteId" = ${INSTITUTE_ID}`);
		await queryRunner.query(`DELETE FROM "sede" WHERE "instituteId" = ${INSTITUTE_ID}`);
	}
}
