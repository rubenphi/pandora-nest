import { MigrationInterface, QueryRunner } from 'typeorm';

export class DeduplicateCourseAreas1795966233952 implements MigrationInterface {
	name = 'DeduplicateCourseAreas1795966233952';

	public async up(queryRunner: QueryRunner): Promise<void> {
		const rows: Array<{
			id: number;
			course_id: number;
			area_id: number;
			active: number | boolean;
			start_date: string | null;
		}> = await queryRunner.query(`
			SELECT id, course_id, area_id, active, start_date
			FROM "course_area"
			ORDER BY course_id ASC, area_id ASC
		`);

		const groups = new Map<string, typeof rows>();
		for (const row of rows) {
			const key = `${row.course_id}:${row.area_id}`;
			const list = groups.get(key) || [];
			list.push(row);
			groups.set(key, list);
		}

		for (const list of groups.values()) {
			if (list.length <= 1) continue;

			const sorted = [...list].sort((a, b) => {
				const aActive = a.active === 1 || a.active === true ? 1 : 0;
				const bActive = b.active === 1 || b.active === true ? 1 : 0;
				if (aActive !== bActive) return bActive - aActive;
				const aDate = a.start_date ? new Date(a.start_date).getTime() : 0;
				const bDate = b.start_date ? new Date(b.start_date).getTime() : 0;
				if (aDate !== bDate) return bDate - aDate;
				return b.id - a.id;
			});

			const [, ...duplicates] = sorted;
			for (const dup of duplicates) {
				await queryRunner.query(`DELETE FROM "course_area" WHERE "id" = ${dup.id}`);
			}
		}
	}

	public async down(): Promise<void> {
		// No safe way to restore deleted duplicate rows.
	}
}
