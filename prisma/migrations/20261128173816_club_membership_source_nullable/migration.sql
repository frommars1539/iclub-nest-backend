-- AlterTable
ALTER TABLE "clubs" ALTER COLUMN "membership_source" DROP NOT NULL,
ALTER COLUMN "membership_source" DROP DEFAULT;
