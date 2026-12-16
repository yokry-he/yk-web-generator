import { Module } from "@nestjs/common";
import { DatabaseModule } from "../../database/database.module";
import { AccountDirectoryService } from "./account-directory.service";

@Module({
  imports: [DatabaseModule],
  providers: [AccountDirectoryService],
  exports: [AccountDirectoryService],
})
export class AccountsModule {}
