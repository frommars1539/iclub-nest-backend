import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators';
import { DomainException } from '../../common/errors/domain.exception';
import { ErrorCode } from '../../common/errors/error-codes';
import { RequirePermission } from '../access/require-permission.decorator';
import type { AuthUser } from '../auth/auth-user';
import { CommitImportDto } from './dto/commit-import.dto';
import { DryRunImportDto } from './dto/dry-run-import.dto';
import { RosterImportService, type ImportActor } from './roster-import.service';

/**
 * Who is importing, taken from the signed-in user and nothing else.
 * members.import already implies a club; this is the second line of defence,
 * and it narrows the types.
 */
function importActor(user: AuthUser): ImportActor {
  if (!user.clubId) {
    throw new DomainException(
      ErrorCode.FORBIDDEN,
      'You do not belong to a club.',
      HttpStatus.FORBIDDEN,
    );
  }
  return { accountId: user.id, clubId: user.clubId, name: user.name };
}

@ApiTags('members')
@ApiBearerAuth()
@Controller('members/import')
export class RosterImportController {
  constructor(private readonly imports: RosterImportService) {}

  /** Compares a roster with the register. Changes no member. 200, like the mock. */
  @Post('dry-run')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('members.import')
  dryRun(@CurrentUser() user: AuthUser, @Body() dto: DryRunImportDto) {
    return this.imports.dryRun(importActor(user), dto);
  }

  /** Applies the stored report the operator reviewed. */
  @Post('commit')
  @HttpCode(HttpStatus.OK)
  @RequirePermission('members.import')
  commit(@CurrentUser() user: AuthUser, @Body() dto: CommitImportDto) {
    return this.imports.commit(importActor(user), dto);
  }
}
