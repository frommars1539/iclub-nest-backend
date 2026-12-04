/*
  Warnings:

  - Added the required column `payload` to the `import_reports` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "import_reports" ADD COLUMN     "payload" JSONB NOT NULL;
