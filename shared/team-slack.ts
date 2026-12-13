export interface TeamSlackMessages {
 channel:{id:string;name:string};since:string;hasMore:boolean;
 messages:{id:string;memberId:string|null;text:string;at:string}[];
}
