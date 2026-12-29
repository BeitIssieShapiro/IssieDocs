#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(Printing, NSObject)

RCT_EXTERN_METHOD(printPDF:(NSString *)path name:(NSString *)name resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject)

@end
