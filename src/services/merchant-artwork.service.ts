import { v2 as cloudinary } from 'cloudinary';
import { config } from '../config';
import prisma from '../lib/prisma';

export async function uploadMerchantArtwork(userId:string,merchantId:string,bytes:Buffer){
 const member=await prisma.merchantMember.findUnique({where:{merchantId_userId:{merchantId,userId}},include:{merchant:true}});
 if(!member?.active||member.role!=='owner'||member.merchant.status==='suspended')throw Object.assign(new Error('Merchant access denied'),{statusCode:403});
 const png=bytes.length>=8&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
 const jpeg=bytes.length>=3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
 if(bytes.length>2*1024*1024||(!png&&!jpeg))throw Object.assign(new Error('Use a PNG or JPEG image up to 2 MB'),{statusCode:400});
 const {cloudName,apiKey,apiSecret}=config.cloudinary;
 if(!cloudName||!apiKey||!apiSecret)throw Object.assign(new Error('Artwork storage unavailable'),{statusCode:503});
 cloudinary.config({cloud_name:cloudName,api_key:apiKey,api_secret:apiSecret,secure:true});
 const uploaded=await new Promise<{publicId:string;url:string}>((resolve,reject)=>{
  const stream=cloudinary.uploader.upload_stream({resource_type:'image',folder:'tick3t/merchants/'+merchantId,allowed_formats:['png','jpg','jpeg'],format:'png',transformation:[{width:1600,height:1600,crop:'limit'}],overwrite:false},(error,result)=>{
   if(error||!result)return reject(Object.assign(new Error('Artwork upload failed'),{statusCode:502}));
   resolve({publicId:result.public_id,url:result.secure_url});
  });
  stream.end(bytes);
 });
 try {
  return await prisma.$transaction(async tx=>{
   const current=await tx.merchantMember.findUnique({where:{merchantId_userId:{merchantId,userId}},include:{merchant:true}});
   if(!current?.active||current.role!=='owner'||current.merchant.status==='suspended')throw Object.assign(new Error('Merchant access denied'),{statusCode:403});
   return tx.merchantArtwork.create({data:{merchantId,...uploaded},select:{id:true,url:true,createdAt:true}});
  },{isolationLevel:'Serializable'});
 } catch(error){await cloudinary.uploader.destroy(uploaded.publicId,{resource_type:'image'}).catch(()=>{});throw error;}
}

export async function listMerchantArtwork(userId:string,merchantId:string){
 return prisma.$transaction(async tx=>{
  const member=await tx.merchantMember.findUnique({where:{merchantId_userId:{merchantId,userId}},include:{merchant:true}});
  if(!member?.active||member.role!=='owner'||member.merchant.status==='suspended')throw Object.assign(new Error('Merchant access denied'),{statusCode:403});
  return tx.merchantArtwork.findMany({where:{merchantId},select:{id:true,url:true,createdAt:true},orderBy:[{createdAt:'desc'},{id:'desc'}],take:100});
 },{isolationLevel:'RepeatableRead'});
}
